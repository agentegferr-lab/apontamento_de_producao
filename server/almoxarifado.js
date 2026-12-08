import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { AppError } from './erros.js'

/**
 * Almoxarifado: cadastro de itens e MOVIMENTOS de estoque (entrada, retirada, devolucao,
 * ajuste de contagem, perda). So nosso, nunca vai pro Nomus (o estoque de la nao e usado).
 * Quem opera e o responsavel pelo almoxarifado (senha propria, ver server/index.js); na saida
 * e na devolucao ele bipa o cracha de quem recebeu ou devolveu o material.
 *
 * O saldo nunca e gravado a parte: e sempre a soma dos movimentos. Nenhum movimento e apagado:
 * um erro se corrige com um ESTORNO, que fica no historico junto do original.
 *
 * Alertas (ver calcularAlertas): saldo zerado ou abaixo do ponto de pedido. O ponto de pedido e
 * o minimo fixo do item ou, sem ele, o calculado pelo consumo das ultimas 4 semanas.
 * A previsao pela programacao do Planejamento fica em server/index.js (precisa do Nomus).
 *
 * Arquivo: dados/almoxarifado.json (fora do Git). Na primeira subida, o cadastro vem de
 * server/almoxarifadoCatalogo.json (itens tirados do Nomus em 03/12/2026).
 */

export const TIPOS = {
  ENTRADA: { rotulo: 'Entrada', sinal: 1 },
  RETIRADA: { rotulo: 'Retirada', sinal: -1 },
  DEVOLUCAO: { rotulo: 'Devolução', sinal: 1 },
  PERDA: { rotulo: 'Perda ou descarte', sinal: -1 },
  AJUSTE: { rotulo: 'Ajuste de contagem', sinal: 0 }, // sinal vem da diferenca contada
  ESTORNO: { rotulo: 'Estorno', sinal: 0 }, // desfaz outro movimento
}

export const CATEGORIAS = ['Bobinas', 'Blocos de EPS', 'Placas de EPS', 'Placas de PIR', 'Fixadores', 'Cola', 'Tintas', 'EPI e consumíveis', 'Outros']
const PREFIXO = { Bobinas: 'BOB', 'Blocos de EPS': 'BLO', 'Placas de EPS': 'EPS', 'Placas de PIR': 'PIR', Fixadores: 'FIX', Cola: 'COL', Tintas: 'TIN', 'EPI e consumíveis': 'EPI', Outros: 'OUT' }

const DIA = 24 * 60 * 60 * 1000
export const JANELA_CONSUMO_DIAS = 28
export const PRAZO_REPOSICAO_DIAS = 7 // prazo medio de compra ate chegar; vira campo por item depois
export const MARGEM_SEGURANCA = 1.5
export const DESFAZER_ATE_MS = 10 * 60 * 1000
const FATOR_CONSUMO_ANORMAL = 5
const MAX_QUANTIDADE = 10_000_000

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ARQUIVO = process.env.ARQUIVO_ALMOXARIFADO ? path.resolve(process.env.ARQUIVO_ALMOXARIFADO) : path.join(__dirname, '..', 'dados', 'almoxarifado.json')
const CATALOGO = path.join(__dirname, 'almoxarifadoCatalogo.json')

let itens = []
let movimentos = []
let migracoes = [] // ajustes de cadastro ja aplicados neste arquivo (cada um roda uma vez so)

// Minimos combinados com a fabrica em 04/12/2026 (estao no catalogo). Num arquivo que ja existia,
// entram uma vez so e apenas onde o item ainda nao tem minimo: nao desfaz um ajuste do almoxarife.
const MIGRACAO_MINIMOS = 'minimos-2026-12-04'

// Tinta era controlada por caixa; a pedido, passou a kg (08/12/2026).
const MIGRACAO_TINTAS_KG = 'tintas-kg-2026-12-08'
export const KG_POR_CAIXA_DE_TINTA = 25

function gravar() {
  fs.mkdirSync(path.dirname(ARQUIVO), { recursive: true })
  fs.writeFileSync(`${ARQUIVO}.tmp`, JSON.stringify({ itens, movimentos, migracoes }, null, 2), 'utf8')
  fs.renameSync(`${ARQUIVO}.tmp`, ARQUIVO)
}

function novoItem(dados, agora = new Date()) {
  return {
    id: crypto.randomUUID(),
    codigo: dados.codigo,
    nome: dados.nome,
    categoria: dados.categoria,
    unidade: dados.unidade,
    prateleira: dados.prateleira ?? '',
    minimo: dados.minimo ?? null,
    codigoNomus: dados.codigoNomus ?? null,
    unidadeNomus: dados.unidadeNomus ?? null,
    // Quantas unidades do Nomus (m², kg...) cabem em 1 unidade daqui. So pra previsao pela
    // programacao (a lista de materiais do Nomus vem na unidade de la). Ex.: m² por bobina.
    conversaoNomus: dados.conversaoNomus ?? null,
    vinculoEps: dados.vinculoEps ?? null,
    ativo: true,
    criadoEm: agora.toISOString(),
  }
}

function carregar() {
  try {
    const dados = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'))
    itens = Array.isArray(dados.itens) ? dados.itens : []
    movimentos = Array.isArray(dados.movimentos) ? dados.movimentos : []
    migracoes = Array.isArray(dados.migracoes) ? dados.migracoes : []
    console.log(`[almoxarifado] ${itens.length} item(ns), ${movimentos.length} movimento(s)`)
  } catch (erro) {
    if (erro.code !== 'ENOENT') {
      // O historico de estoque nao pode ser sobrescrito por um arquivo vazio.
      fs.copyFileSync(ARQUIVO, `${ARQUIVO}.ilegivel-${Date.now()}`)
      console.error(`[almoxarifado] ARQUIVO ILEGIVEL (${ARQUIVO}) — copia guardada, subindo vazio:`, erro.message)
      itens = []
      movimentos = []
      return
    }
    // Primeira subida: cadastro inicial a partir do catalogo (saldo zero; a contagem inicial
    // pelo app da o saldo de verdade).
    const catalogo = JSON.parse(fs.readFileSync(CATALOGO, 'utf8'))
    itens = catalogo.map((c) => novoItem(c))
    movimentos = []
    migracoes = [MIGRACAO_TINTAS_KG, MIGRACAO_MINIMOS] // o catalogo ja vem em kg e com os minimos
    gravar()
    console.log(`[almoxarifado] cadastro inicial com ${itens.length} item(ns) do catalogo`)
  }
}

// Historico zerado a pedido em 07/12/2026 (eram os lancamentos de teste da implantacao): os
// movimentos feitos ate este instante saem e os saldos voltam a zero; itens e minimos ficam.
// So apaga o que e anterior ao corte, entao pode rodar em toda subida sem tocar no que veio depois.
const CORTE_ZERAGEM = '2026-12-07T14:25:24.000Z'

function zerarHistoricoAntigo() {
  const ficam = movimentos.filter((m) => !(m.em <= CORTE_ZERAGEM))
  const saem = movimentos.length - ficam.length
  if (!saem) return
  // Copia do arquivo inteiro antes de apagar. Se a copia falhar, o servidor para sem apagar nada.
  fs.copyFileSync(ARQUIVO, `${ARQUIVO}.antes-de-zerar-2026-12-07`)
  movimentos = ficam
  gravar()
  console.log(`[almoxarifado] historico zerado: ${saem} movimento(s) removido(s), copia em ${ARQUIVO}.antes-de-zerar-2026-12-07`)
}

/** Converte para kg o que estava em caixa: minimo e todo o historico (o saldo e a soma dele). */
function converterTintasParaKg() {
  if (migracoes.includes(MIGRACAO_TINTAS_KG)) return
  const emCaixa = itens.filter((i) => i.categoria === 'Tintas' && /^caixas?$/i.test(String(i.unidade).trim()))
  if (emCaixa.length) fs.copyFileSync(ARQUIVO, `${ARQUIVO}.antes-tintas-kg`)
  const ids = new Set(emCaixa.map((i) => i.id))
  const emKg = (n) => Math.round(n * KG_POR_CAIXA_DE_TINTA * 1000) / 1000
  for (const item of emCaixa) {
    item.unidade = 'kg'
    if (item.minimo != null) item.minimo = emKg(item.minimo)
    // No Nomus a tinta ja e em kg: agora e 1 para 1 (liga a previsao pela programacao).
    if (String(item.unidadeNomus ?? '').toUpperCase() === 'KG') item.conversaoNomus = 1
    else if (item.conversaoNomus != null) item.conversaoNomus /= KG_POR_CAIXA_DE_TINTA
  }
  for (const m of movimentos) {
    if (!ids.has(m.itemId)) continue
    for (const campo of ['quantidade', 'delta', 'saldoApos', 'saldoAntes']) if (m[campo] != null) m[campo] = emKg(m[campo])
  }
  migracoes.push(MIGRACAO_TINTAS_KG)
  gravar()
  console.log(`[almoxarifado] ${emCaixa.length} tinta(s) convertida(s) de caixa para kg`)
}

function aplicarMinimos() {
  if (migracoes.includes(MIGRACAO_MINIMOS)) return
  const doCatalogo = new Map(JSON.parse(fs.readFileSync(CATALOGO, 'utf8')).map((c) => [c.codigo, c]))
  let n = 0
  for (const item of itens) {
    const m = doCatalogo.get(item.codigo)?.minimo
    if (item.minimo == null && m != null) {
      item.minimo = m
      n += 1
    }
  }
  migracoes.push(MIGRACAO_MINIMOS)
  gravar()
  console.log(`[almoxarifado] estoque minimo aplicado em ${n} item(ns)`)
}

carregar()
zerarHistoricoAntigo()
if (itens.length) {
  converterTintasParaKg() // antes dos minimos: os do catalogo ja estao em kg
  aplicarMinimos()
}

// --- Calculos puros (testaveis sem arquivo) ----------------------------------------------

/** Movimento que ainda conta (nem estornado nem o proprio estorno). */
const conta = (m) => !m.estornadoPor && m.tipo !== 'ESTORNO'

export function saldosPorItem(lista) {
  const saldos = new Map()
  for (const m of lista) saldos.set(m.itemId, arred((saldos.get(m.itemId) ?? 0) + m.delta))
  return saldos
}

const arred = (n) => Math.round(n * 1000) / 1000

/** Consumo medio por dia (retiradas + perdas - devolucoes) nos ultimos `dias`. */
export function consumoDiario(movimentosDoItem, agora = new Date(), dias = JANELA_CONSUMO_DIAS) {
  const desde = agora.getTime() - dias * DIA
  let total = 0
  for (const m of movimentosDoItem) {
    if (!conta(m) || Date.parse(m.em) < desde) continue
    if (m.tipo === 'RETIRADA' || m.tipo === 'PERDA') total += m.quantidade
    else if (m.tipo === 'DEVOLUCAO') total -= m.quantidade
  }
  return Math.max(0, total) / dias
}

/**
 * Situacao de cada item: saldo, consumo, ponto de pedido (minimo fixo ou automatico), dias que
 * o saldo aguenta e quanto comprar. `situacao`: ZERADO, BAIXO, OK ou SEM_USO (nunca teve
 * entrada nem minimo: item cadastrado que ainda nao e estocado, nao gera alerta).
 */
export function calcularSituacao(item, movimentosDoItem, agora = new Date()) {
  const saldo = arred(movimentosDoItem.reduce((s, m) => s + m.delta, 0))
  const porDia = consumoDiario(movimentosDoItem, agora)
  const automatico = porDia > 0 ? Math.ceil(porDia * PRAZO_REPOSICAO_DIAS * MARGEM_SEGURANCA) : null
  const ponto = item.minimo ?? automatico
  const ultimo = movimentosDoItem.reduce((max, m) => (m.em > max ? m.em : max), '')
  const usado = movimentosDoItem.length > 0 || item.minimo != null

  let situacao = 'OK'
  if (!usado) situacao = 'SEM_USO'
  else if (saldo <= 0) situacao = 'ZERADO'
  else if (ponto != null && saldo < ponto) situacao = 'BAIXO'

  // Repor ate o dobro do ponto de pedido (cobre o prazo de entrega e o consumo ate a proxima compra).
  const comprar = situacao === 'ZERADO' || situacao === 'BAIXO' ? Math.max(1, Math.ceil((ponto ?? 1) * 2 - saldo)) : 0
  const parado = saldo > 0 && ultimo !== '' && agora.getTime() - Date.parse(ultimo) > 90 * DIA

  return {
    saldo,
    consumoDiario: Math.round(porDia * 100) / 100,
    pontoPedido: ponto,
    minimoOrigem: item.minimo != null ? 'FIXO' : automatico != null ? 'AUTOMATICO' : null,
    diasRestantes: porDia > 0 ? Math.max(0, Math.floor(saldo / porDia)) : null,
    situacao,
    comprar,
    parado,
    ultimoMovimento: ultimo || null,
  }
}

/** Retirada muito acima do normal (5x a media das ultimas, com ao menos 3 de historico). */
export function retiradaAnormal(quantidade, movimentosDoItem, agora = new Date()) {
  const desde = agora.getTime() - 90 * DIA
  const anteriores = movimentosDoItem.filter((m) => m.tipo === 'RETIRADA' && conta(m) && Date.parse(m.em) >= desde)
  if (anteriores.length < 3) return null
  const media = anteriores.reduce((s, m) => s + m.quantidade, 0) / anteriores.length
  return quantidade > media * FATOR_CONSUMO_ANORMAL ? Math.round(media * 100) / 100 : null
}

// --- Validacao -----------------------------------------------------------------------------

/** Quantidade positiva: aceita "1.234,5", "12,5" ou 12.5; ate 3 casas. */
export function lerQuantidade(valor, nome = 'Quantidade') {
  let t = typeof valor === 'number' ? String(valor) : String(valor ?? '').trim()
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  const n = Number(t)
  if (!t || !Number.isFinite(n) || n <= 0) throw new AppError(`${nome} deve ser maior que zero.`, 400, 'QUANTIDADE_INVALIDA')
  if (n > MAX_QUANTIDADE) throw new AppError(`${nome} grande demais.`, 400, 'QUANTIDADE_INVALIDA')
  return arred(n)
}

const texto = (v, max = 200) => String(v ?? '').trim().slice(0, max)

function buscarItem(id) {
  const item = itens.find((i) => i.id === id)
  if (!item) throw new AppError('Item não encontrado.', 404)
  return item
}

const doItem = (itemId) => movimentos.filter((m) => m.itemId === itemId)

function comSituacao(item, agora = new Date()) {
  return { ...item, ...calcularSituacao(item, doItem(item.id), agora) }
}

function proximoCodigo(categoria) {
  const prefixo = PREFIXO[categoria] ?? 'OUT'
  const usados = itens.map((i) => i.codigo).filter((c) => c.startsWith(`${prefixo}-`)).map((c) => Number(c.slice(prefixo.length + 1)) || 0)
  return `${prefixo}-${String(Math.max(0, ...usados) + 1).padStart(3, '0')}`
}

function normalizarCodigo(c) {
  return String(c ?? '').trim().toUpperCase().replace(/\s+/g, '')
}

// --- API do modulo -------------------------------------------------------------------------

export const almoxarifado = {
  categorias() {
    return CATEGORIAS
  },

  /** Itens ativos (ou todos) com saldo e situacao, por categoria e nome. */
  listarItens({ todos = false } = {}, agora = new Date()) {
    return itens
      .filter((i) => todos || i.ativo)
      .map((i) => comSituacao(i, agora))
      .sort((a, b) => CATEGORIAS.indexOf(a.categoria) - CATEGORIAS.indexOf(b.categoria) || a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true }))
  },

  /** Item pelo codigo da etiqueta (BOB-001) ou pelo codigo do Nomus. */
  porCodigo(codigo) {
    const alvo = normalizarCodigo(codigo)
    const item = itens.find((i) => i.ativo && (normalizarCodigo(i.codigo) === alvo || (i.codigoNomus && normalizarCodigo(i.codigoNomus) === alvo)))
    if (!item) throw new AppError(`Nenhum item com o código ${codigo}. Confira a etiqueta ou busque pelo nome.`, 404, 'ITEM_NAO_ENCONTRADO')
    return comSituacao(item)
  },

  criarItem(dados) {
    const nome = texto(dados.nome)
    if (!nome) throw new AppError('Informe o nome do item.', 400)
    if (!CATEGORIAS.includes(dados.categoria)) throw new AppError('Escolha a categoria.', 400)
    const unidade = texto(dados.unidade, 20)
    if (!unidade) throw new AppError('Informe a unidade (ex.: un, caixa, bobina).', 400)
    const item = novoItem({
      codigo: proximoCodigo(dados.categoria),
      nome,
      categoria: dados.categoria,
      unidade,
      prateleira: texto(dados.prateleira, 20),
      minimo: dados.minimo === '' || dados.minimo == null ? null : lerQuantidade(dados.minimo, 'Mínimo'),
      codigoNomus: texto(dados.codigoNomus, 30) || null,
      conversaoNomus: dados.conversaoNomus === '' || dados.conversaoNomus == null ? null : lerQuantidade(dados.conversaoNomus, 'Conversão'),
    })
    itens.push(item)
    gravar()
    return comSituacao(item)
  },

  /** Edita o cadastro (nunca o codigo nem o saldo). */
  atualizarItem(id, dados) {
    const item = buscarItem(id)
    if (dados.nome !== undefined) {
      const nome = texto(dados.nome)
      if (!nome) throw new AppError('O nome não pode ficar vazio.', 400)
      item.nome = nome
    }
    if (dados.categoria !== undefined) {
      if (!CATEGORIAS.includes(dados.categoria)) throw new AppError('Categoria inválida.', 400)
      item.categoria = dados.categoria
    }
    if (dados.unidade !== undefined) item.unidade = texto(dados.unidade, 20) || item.unidade
    if (dados.prateleira !== undefined) item.prateleira = texto(dados.prateleira, 20)
    if (dados.minimo !== undefined) item.minimo = dados.minimo === '' || dados.minimo == null ? null : lerQuantidade(dados.minimo, 'Mínimo')
    if (dados.codigoNomus !== undefined) item.codigoNomus = texto(dados.codigoNomus, 30) || null
    if (dados.conversaoNomus !== undefined) item.conversaoNomus = dados.conversaoNomus === '' || dados.conversaoNomus == null ? null : lerQuantidade(dados.conversaoNomus, 'Conversão')
    if (dados.ativo !== undefined) item.ativo = Boolean(dados.ativo)
    gravar()
    return comSituacao(item)
  },

  /**
   * Registra um movimento. RETIRADA pode deixar o saldo negativo (o material pode ter chegado
   * sem entrada): grava e marca `semSaldo` pro almoxarife ver. Retirada 5x acima do normal pede
   * confirmacao (409 CONSUMO_ACIMA_DO_NORMAL) — protege contra 5000 digitado no lugar de 500.
   */
  movimentar({ tipo, itemId, quantidade, colaborador = null, ordem = null, fornecedor, nf, motivo, observacao, confirmarExcesso = false, origem = null, registradoPor = null }, agora = new Date()) {
    if (!TIPOS[tipo] || tipo === 'ESTORNO' || tipo === 'AJUSTE') throw new AppError('Tipo de movimento inválido.', 400)
    const item = buscarItem(itemId)
    if (!item.ativo) throw new AppError(`${item.nome} está inativo.`, 409)
    const q = lerQuantidade(quantidade)
    if (tipo === 'PERDA' && !texto(motivo)) throw new AppError('Informe o motivo da perda ou descarte.', 400)

    const anteriores = doItem(item.id)
    if (tipo === 'RETIRADA' && !confirmarExcesso) {
      const media = retiradaAnormal(q, anteriores, agora)
      if (media != null) {
        throw new AppError(
          `${q} ${item.unidade} é bem mais do que o normal para ${item.nome} (média de ${String(media).replace('.', ',')} por retirada). Confira o número.`,
          409,
          'CONSUMO_ACIMA_DO_NORMAL',
        )
      }
    }
    const saldoAntes = arred(anteriores.reduce((s, m) => s + m.delta, 0))
    const delta = TIPOS[tipo].sinal * q
    const movimento = {
      id: crypto.randomUUID(),
      itemId: item.id,
      tipo,
      quantidade: q,
      delta,
      saldoApos: arred(saldoAntes + delta),
      semSaldo: tipo !== 'ENTRADA' && tipo !== 'DEVOLUCAO' && saldoAntes + delta < 0,
      colaborador: colaborador ? { id: colaborador.id ?? null, nome: colaborador.nome ?? null, matricula: colaborador.matricula ?? null } : null,
      ordem,
      fornecedor: texto(fornecedor) || null,
      nf: texto(nf, 40) || null,
      motivo: texto(motivo) || null,
      observacao: texto(observacao, 500) || null,
      origem,
      // Quem registrou no sistema (o responsavel pelo almoxarifado). `colaborador` e quem
      // recebeu ou devolveu o material.
      registradoPor: texto(registradoPor, 120) || null,
      em: agora.toISOString(),
    }
    movimentos.push(movimento)
    gravar()
    return { movimento, item: comSituacao(item, agora) }
  },

  /** Desfaz um movimento recente (ate 10 min): grava um ESTORNO, nada e apagado. */
  desfazer(id, { por = null, admin = false, registradoPor = null } = {}, agora = new Date()) {
    const original = movimentos.find((m) => m.id === id)
    if (!original) throw new AppError('Movimento não encontrado.', 404)
    if (original.tipo === 'ESTORNO') throw new AppError('Um estorno não pode ser desfeito.', 409)
    if (original.estornadoPor) throw new AppError('Este movimento já foi desfeito.', 409, 'JA_DESFEITO')
    if (!admin && agora.getTime() - Date.parse(original.em) > DESFAZER_ATE_MS) {
      throw new AppError('Passou o tempo para desfazer. Peça ao almoxarife para corrigir.', 409, 'PRAZO_DESFAZER')
    }
    const saldoAntes = arred(doItem(original.itemId).reduce((s, m) => s + m.delta, 0))
    const estorno = {
      id: crypto.randomUUID(),
      itemId: original.itemId,
      tipo: 'ESTORNO',
      quantidade: original.quantidade,
      delta: -original.delta,
      saldoApos: arred(saldoAntes - original.delta),
      estorna: original.id,
      colaborador: por,
      registradoPor: texto(registradoPor, 120) || null,
      origem: original.origem,
      em: agora.toISOString(),
    }
    original.estornadoPor = estorno.id
    movimentos.push(estorno)
    gravar()
    return { estorno, item: comSituacao(buscarItem(original.itemId), agora) }
  },

  /** Contagem (inventario e saldo inicial): grava AJUSTE so onde a contagem difere do saldo. */
  contagem(contagens, { responsavel = null, registradoPor = null } = {}, agora = new Date()) {
    if (!Array.isArray(contagens) || contagens.length === 0) throw new AppError('Nenhum item contado.', 400)
    const ajustes = []
    for (const { itemId, contado, motivo } of contagens) {
      const item = buscarItem(itemId)
      let t = String(contado ?? '').trim()
      if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
      const n = Number(t)
      if (t === '' || !Number.isFinite(n) || n < 0) throw new AppError(`Contagem inválida para ${item.nome}.`, 400)
      const saldo = arred(doItem(item.id).reduce((s, m) => s + m.delta, 0))
      const diferenca = arred(n - saldo)
      if (diferenca === 0) continue
      const movimento = {
        id: crypto.randomUUID(),
        itemId: item.id,
        tipo: 'AJUSTE',
        quantidade: Math.abs(diferenca),
        delta: diferenca,
        saldoApos: arred(n),
        saldoAntes: saldo,
        colaborador: responsavel,
        registradoPor: texto(registradoPor, 120) || null,
        motivo: texto(motivo) || 'Contagem',
        em: agora.toISOString(),
      }
      movimentos.push(movimento)
      ajustes.push({ itemId: item.id, nome: item.nome, unidade: item.unidade, antes: saldo, contado: arred(n), diferenca })
    }
    if (ajustes.length) gravar()
    return ajustes
  },

  /** Historico (mais recente primeiro), opcionalmente de um item e/ou periodo AAAA-MM-DD. */
  listarMovimentos({ itemId, inicio, fim, limite = 500 } = {}) {
    const nomes = new Map(itens.map((i) => [i.id, i]))
    return movimentos
      .filter((m) => (!itemId || m.itemId === itemId) && (!inicio || m.em.slice(0, 10) >= inicio) && (!fim || m.em.slice(0, 10) <= fim))
      .sort((a, b) => b.em.localeCompare(a.em))
      .slice(0, limite)
      .map((m) => ({ ...m, rotulo: TIPOS[m.tipo]?.rotulo ?? m.tipo, item: { codigo: nomes.get(m.itemId)?.codigo, nome: nomes.get(m.itemId)?.nome, unidade: nomes.get(m.itemId)?.unidade } }))
  },

  /** Alertas pra faixa do topo e a lista de compras. */
  alertas(agora = new Date()) {
    const lista = this.listarItens({}, agora)
    const ordem = { ZERADO: 0, BAIXO: 1 }
    const repor = lista.filter((i) => i.situacao === 'ZERADO' || i.situacao === 'BAIXO').sort((a, b) => ordem[a.situacao] - ordem[b.situacao] || (a.diasRestantes ?? 0) - (b.diasRestantes ?? 0))
    const semSaldo = movimentos.filter((m) => m.semSaldo && conta(m) && agora.getTime() - Date.parse(m.em) < 7 * DIA)
    return {
      repor,
      parados: lista.filter((i) => i.parado),
      retiradasSemSaldo: semSaldo.map((m) => ({ ...m, item: lista.find((i) => i.id === m.itemId) ?? null })),
      totais: { itens: lista.length, zerados: repor.filter((i) => i.situacao === 'ZERADO').length, baixos: repor.filter((i) => i.situacao === 'BAIXO').length },
    }
  },

  /** Producao de EPS (server/eps.js): baixa os blocos e da entrada nas placas. */
  registrarProducaoEps(lancamento, agora = new Date()) {
    const origem = `eps:${lancamento.id}`
    if (movimentos.some((m) => m.origem === origem)) return []
    const bloco = itens.find((i) => i.ativo && i.vinculoEps === 'BLOCO')
    const placa = itens.find((i) => i.ativo && i.vinculoEps === lancamento.tipo)
    const colaborador = lancamento.colaborador ?? null
    const feitos = []
    if (bloco && lancamento.blocos > 0) {
      feitos.push(this.movimentar({ tipo: 'RETIRADA', itemId: bloco.id, quantidade: lancamento.blocos, colaborador, origem, confirmarExcesso: true, observacao: 'Produção de EPS' }, agora).movimento)
    }
    const comprimento = lancamento.comprimentoM ?? 1
    const placas = arred((lancamento.metros ?? 0) / comprimento)
    if (placa && placas > 0) {
      feitos.push(this.movimentar({ tipo: 'ENTRADA', itemId: placa.id, quantidade: placas, colaborador, origem, observacao: 'Produção de EPS' }, agora).movimento)
    }
    return feitos
  },

  /** Lancamento de EPS cancelado: estorna o que ele movimentou. */
  estornarOrigem(origem, { por = null } = {}, agora = new Date()) {
    return movimentos.filter((m) => m.origem === origem && conta(m)).map((m) => this.desfazer(m.id, { por, admin: true }, agora).estorno)
  },

  itensPorId(ids) {
    const alvo = new Set(ids)
    return itens.filter((i) => alvo.has(i.id))
  },
}
