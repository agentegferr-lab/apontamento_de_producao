import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { AppError } from './erros.js'

/**
 * RNC — Relatorio de Nao Conformidade, no formato do formulario FQ-001 do Grupo Gferro.
 *
 * O operador abre (parte simples da secao 01/02: quem, onde, o que, quanto, foto) e a
 * Qualidade trata o resto (secoes 03 a 08). Regras do formulario (pagina 4):
 *  - numeracao RNC-sequencial/ano;
 *  - um criterio da secao 04 marcado ja exige acao corretiva;
 *  - prazos a partir da abertura: disposicao 24 h, decisao 2 dias uteis, causa+plano 10 dias
 *    uteis; verificacao de eficacia de 30 a 90 dias apos concluir as acoes.
 * "Dia util" aqui e segunda a sexta (feriados nao sao descontados).
 *
 * Todos os campos sao obrigatorios, menos a foto: o operador nao abre sem preencher, e a
 * Qualidade salva aos poucos mas so encerra sem pendencias (ver pendenciasDe).
 *
 * So nosso, nunca vai pro Nomus. Registros em dados/rnc.json e fotos em dados/rnc-fotos/.
 */

export const SETORES = ['Corte', 'Corte/Dobra', 'Corte/Forro', 'Pintura', 'Colagem', 'EPS', 'Expedição', 'Logística', 'Recebimento', 'Comercial', 'Administrativo']
export const SETORES_ORIGEM = [...SETORES, 'Fornecedor', 'Não sei']
export const TIPOS_PROBLEMA = ['Medida errada', 'Pintura / cor', 'Amassado ou risco', 'Colagem soltando', 'Material com defeito', 'Erro na ordem ou pedido', 'Falta de material', 'Máquina / equipamento', 'Outro']
export const UNIDADES = ['m²', 'm', 'un', 'kg']
export const ORIGENS = [
  { id: 'RECEBIMENTO', rotulo: 'Recebimento (fornecedor)' },
  { id: 'PRODUCAO', rotulo: 'Processo / produção' },
  { id: 'INSPECAO_FINAL', rotulo: 'Inspeção final' },
  { id: 'RECLAMACAO_CLIENTE', rotulo: 'Reclamação de cliente' },
  { id: 'AUDITORIA', rotulo: 'Auditoria interna' },
  { id: 'DESVIO', rotulo: 'Desvio de procedimento' },
  { id: 'OUTRA', rotulo: 'Outra' },
]
export const GRAVIDADES = [
  { id: 'BAIXA', rotulo: 'Baixa', quando: 'Desvio sem efeito na função do produto, corrigido no próprio setor.' },
  { id: 'MEDIA', rotulo: 'Média', quando: 'Exige retrabalho ou sucata, ou atrasa a entrega, sem chegar ao cliente.' },
  { id: 'ALTA', rotulo: 'Alta', quando: 'Chegou ao cliente, afeta segurança ou função, ou gera custo relevante.' },
]
export const DISPOSICOES = [
  { id: 'RETRABALHO', rotulo: 'Retrabalho / reparo' },
  { id: 'SUCATA', rotulo: 'Sucata / descarte' },
  { id: 'CONCESSAO', rotulo: 'Uso sob concessão' },
  { id: 'DEVOLUCAO', rotulo: 'Devolução ao fornecedor' },
  { id: 'RECLASSIFICACAO', rotulo: 'Reclassificação / outro uso' },
]
export const ISHIKAWA = [
  { id: 'METODO', rotulo: 'Método', dica: 'procedimento, instrução de trabalho' },
  { id: 'MAO_DE_OBRA', rotulo: 'Mão de obra', dica: 'treinamento, experiência' },
  { id: 'MAQUINA', rotulo: 'Máquina', dica: 'equipamento, ferramenta' },
  { id: 'MATERIAL', rotulo: 'Material', dica: 'matéria-prima, fornecedor' },
  { id: 'MEDICAO', rotulo: 'Medição', dica: 'instrumento, calibração, critério' },
  { id: 'MEIO_AMBIENTE', rotulo: 'Meio ambiente', dica: 'layout, temperatura, iluminação' },
]
export const STATUS = {
  ABERTA: 'Aguardando disposição',
  DECISAO: 'Aguardando decisão',
  ANALISE: 'Análise de causa',
  ACAO: 'Ações em andamento',
  VERIFICACAO: 'Verificação de eficácia',
  ENCERRAMENTO: 'Pronta para encerrar',
  ENCERRADA: 'Encerrada',
  CANCELADA: 'Cancelada',
}

export const MAX_FOTOS = 5
const MAX_ACOES = 20
const DIA = 24 * 60 * 60 * 1000

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ARQUIVO = process.env.ARQUIVO_RNC ? path.resolve(process.env.ARQUIVO_RNC) : path.join(__dirname, '..', 'dados', 'rnc.json')
const PASTA_FOTOS = process.env.PASTA_RNC_FOTOS ? path.resolve(process.env.PASTA_RNC_FOTOS) : path.join(__dirname, '..', 'dados', 'rnc-fotos')

let itens = []

function carregar() {
  try {
    const dados = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'))
    itens = Array.isArray(dados) ? dados : []
    console.log(`[rnc] ${itens.length} RNC(s) recuperada(s)`)
  } catch (erro) {
    if (erro.code !== 'ENOENT') {
      // Diferente dos outros modulos, aqui NAO sobe vazio em silencio: gravar por cima de um
      // arquivo ilegivel apagaria o historico da Qualidade e reiniciaria a numeracao.
      fs.copyFileSync(ARQUIVO, `${ARQUIVO}.ilegivel-${Date.now()}`)
      console.error(`[rnc] ARQUIVO ILEGIVEL (${ARQUIVO}) — copia guardada, subindo vazio:`, erro.message)
    }
    itens = []
  }
}

function gravar() {
  fs.mkdirSync(path.dirname(ARQUIVO), { recursive: true })
  fs.writeFileSync(`${ARQUIVO}.tmp`, JSON.stringify(itens, null, 2), 'utf8')
  fs.renameSync(`${ARQUIVO}.tmp`, ARQUIVO)
}

carregar()

// --- Limpeza do que vem da tela -----------------------------------------------------------

const texto = (v, max = 2000) => String(v ?? '').trim().slice(0, max)
const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : '')
const doConjunto = (v, validos) => (validos.includes(v) ? v : null)
const simNao = (v) => (v === true || v === false ? v : null)

/** Numero zero ou positivo ("1.234,5", "12,5" ou 12.5); vazio/invalido = null. */
export function numero(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null
  let t = String(v ?? '').trim()
  if (!t) return null
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? n : null
}

// --- Regras do formulario -----------------------------------------------------------------

/** Soma dias uteis (segunda a sexta) a uma data. */
export function somarDiasUteis(inicio, dias) {
  const d = new Date(inicio)
  let faltam = dias
  while (faltam > 0) {
    d.setDate(d.getDate() + 1)
    if (d.getDay() !== 0 && d.getDay() !== 6) faltam -= 1
  }
  return d
}

/** Outras RNCs (nao canceladas) do mesmo setor de origem e tipo nos 90 dias anteriores. */
export function ocorrenciasAnteriores(r, todas) {
  const quando = Date.parse(r.abertaEm)
  return todas
    .filter((o) => o.id !== r.id && !o.cancelada && o.setorOrigem === r.setorOrigem && o.tipoProblema === r.tipoProblema)
    .filter((o) => {
      const t = Date.parse(o.abertaEm)
      return t <= quando && quando - t <= 90 * DIA
    })
    .map((o) => o.numero)
}

/** Secao 04: criterios que, marcados, EXIGEM acao corretiva. */
export function criteriosDeAcao(r, todas = []) {
  const anteriores = ocorrenciasAnteriores(r, todas)
  const criterios = {
    gravidadeAlta: r.gravidade === 'ALTA',
    reincidencia: r.reincidencia?.sim === true || anteriores.length >= 1, // 2 ou mais ocorrencias contando esta
    clienteOuAuditoria: r.origem === 'RECLAMACAO_CLIENTE' || r.origem === 'AUDITORIA',
    custoAcima: r.custoLimite != null && r.custo != null && r.custo > r.custoLimite,
  }
  return { ...criterios, exige: Object.values(criterios).some(Boolean), anteriores }
}

const acoesValidas = (r) => (r.acoes ?? []).filter((a) => a.oque)

export function statusDe(r) {
  if (r.cancelada) return 'CANCELADA'
  if (r.encerradaEm) return 'ENCERRADA'
  if (!Object.values(r.disposicoes ?? {}).some((d) => d.marcado)) return 'ABERTA'
  if (!r.decisao?.tipo) return 'DECISAO'
  if (r.decisao.tipo === 'CORRECAO') return 'ENCERRAMENTO'
  const acoes = acoesValidas(r)
  if (!r.causaRaiz || acoes.length === 0) return 'ANALISE'
  if (acoes.some((a) => !a.ok)) return 'ACAO'
  if (r.verificacao?.resultado === 'NAO_EFICAZ') return 'ANALISE' // refazer a analise de causa
  if (r.verificacao?.resultado !== 'EFICAZ') return 'VERIFICACAO'
  return 'ENCERRAMENTO'
}

const fimDoDia = (iso) => new Date(`${iso}T23:59:59`)

/** Prazo da etapa em que a RNC esta (ISO) e se ja passou. */
export function prazoDe(r, agora = new Date()) {
  const status = statusDe(r)
  const aberta = new Date(r.abertaEm)
  let prazo = null
  if (status === 'ABERTA') prazo = new Date(aberta.getTime() + DIA)
  else if (status === 'DECISAO') prazo = somarDiasUteis(aberta, 2)
  else if (status === 'ANALISE') prazo = somarDiasUteis(aberta, 10)
  else if (status === 'ACAO') {
    const datas = acoesValidas(r).filter((a) => !a.ok && a.quando).map((a) => a.quando).sort()
    prazo = datas[0] ? fimDoDia(datas[0]) : null
  } else if (status === 'VERIFICACAO') {
    if (r.verificacao?.dataPrevista) prazo = fimDoDia(r.verificacao.dataPrevista)
    else if (r.acoesConcluidasEm) prazo = new Date(Date.parse(r.acoesConcluidasEm) + 90 * DIA)
  }
  return { prazo: prazo ? prazo.toISOString() : null, atrasada: Boolean(prazo && prazo < agora) }
}

/**
 * Campos que ainda faltam pra encerrar ("secao · campo"). Obrigatorio e tudo que se aplica a
 * RNC, menos a foto (e as caixas de evidencia, que a foto marca): secoes 05 a 07 so quando a
 * decisao e acao corretiva; campos "qual?" so quando a opcao correspondente foi marcada.
 */
export function pendenciasDe(r) {
  const faltam = []
  const exigir = (secao, campo, valor) => {
    if (valor === null || valor === undefined || valor === '') faltam.push(`${secao} · ${campo}`)
  }

  exigir('01', 'Setor que detectou', r.setorDeteccao)
  exigir('01', 'Setor de origem', r.setorOrigem)
  exigir('01', 'Produto / material / serviço', r.produto)
  exigir('01', 'Código / lote / OP / NF', r.referencia)
  exigir('01', 'Quantidade afetada', r.quantidade)
  exigir('01', 'Unidade', r.unidade)
  exigir('01', 'Cliente ou fornecedor', r.clienteFornecedor)
  exigir('01', 'Origem', r.origem)
  if (r.origem === 'OUTRA') exigir('01', 'Qual origem', r.origemOutra)
  exigir('01', 'Gravidade', r.gravidade)
  exigir('01', 'Reincidência', r.reincidencia?.sim)
  if (r.reincidencia?.sim) exigir('01', 'RNC anterior nº', r.reincidencia.rncAnterior)

  exigir('02', 'Requisito / especificação esperada', r.requisito)
  exigir('02', 'O que foi encontrado', r.encontrado)
  if (r.evidencias?.outra) exigir('02', 'Qual evidência', r.evidencias.outraTexto)

  const marcadas = DISPOSICOES.filter((d) => r.disposicoes?.[d.id]?.marcado)
  if (marcadas.length === 0) faltam.push('03 · Disposição imediata')
  for (const { id, rotulo } of marcadas) {
    const d = r.disposicoes[id]
    exigir('03', `${rotulo}: quantidade`, d.quantidade)
    exigir('03', `${rotulo}: responsável`, d.responsavel)
    exigir('03', `${rotulo}: data`, d.data)
    if (id === 'CONCESSAO') exigir('03', `${rotulo}: aprovado por`, d.aprovadoPor)
  }
  exigir('03', 'Outros itens do lote verificados', r.outrosVerificados)
  exigir('03', 'Custo estimado (pode ser 0)', r.custo)

  exigir('04', 'Custo que exige ação (limite)', r.custoLimite)
  exigir('04', 'Decisão', r.decisao?.tipo)
  exigir('04', 'Responsável pela decisão', r.decisao?.responsavel)
  exigir('04', 'Data da decisão', r.decisao?.data)

  const comAcao = r.decisao?.tipo === 'ACAO'
  if (comAcao) {
    exigir('05', 'Equipe da análise', r.equipe)
    for (let i = 0; i < 5; i++) exigir('05', `${i + 1}º porquê`, r.porques?.[i])
    const categorias = ISHIKAWA.filter((m) => r.ishikawa?.[m.id]?.marcado)
    if (categorias.length === 0) faltam.push('05 · Ishikawa: marque ao menos uma categoria')
    for (const { id, rotulo } of categorias) exigir('05', `Ishikawa ${rotulo}: descrição`, r.ishikawa[id].descricao)
    exigir('05', 'Causa raiz', r.causaRaiz)

    if (!r.acoes?.length) faltam.push('06 · Ao menos uma ação')
    ;(r.acoes ?? []).forEach((a, i) => {
      for (const [campo, nome] of [['oque', 'o quê'], ['porque', 'por quê'], ['quem', 'quem'], ['onde', 'onde'], ['quando', 'quando'], ['como', 'como'], ['custo', 'quanto (pode ser 0)']]) {
        exigir('06', `Ação ${i + 1}: ${nome}`, a[campo])
      }
      if (!a.ok) faltam.push(`06 · Ação ${i + 1}: concluir (OK)`)
    })
    exigir('06', 'Documentos a atualizar', r.documentosAtualizar)

    const v = r.verificacao ?? {}
    exigir('07', 'Data prevista', v.dataPrevista)
    exigir('07', 'Data da verificação', v.data)
    exigir('07', 'Nova ocorrência no período', v.novaOcorrencia)
    if (v.novaOcorrencia) exigir('07', 'RNC da nova ocorrência', v.rncNova)
    exigir('07', 'Resultado', v.resultado)
    exigir('07', 'Como foi verificado', v.como)

    exigir('08', 'Responsável pelas ações: nome', r.assinaturas?.responsavelAcoes?.nome)
    exigir('08', 'Responsável pelas ações: data', r.assinaturas?.responsavelAcoes?.data)
  }
  exigir('08', 'Verificação da Qualidade: nome', r.assinaturas?.qualidade?.nome)
  exigir('08', 'Verificação da Qualidade: data', r.assinaturas?.qualidade?.data)
  return faltam
}

function completa(r) {
  const status = statusDe(r)
  return { ...r, status, statusRotulo: STATUS[status], ...prazoDe(r), criterios: criteriosDeAcao(r, itens), pendencias: pendenciasDe(r) }
}

function buscar(id) {
  const r = itens.find((i) => i.id === id)
  if (!r) throw new AppError('RNC não encontrada.', 404)
  return r
}

function buscarAberta(id) {
  const r = buscar(id)
  if (r.encerradaEm || r.cancelada) throw new AppError(`A ${r.numero} já está ${r.cancelada ? 'cancelada' : 'encerrada'} e não pode ser alterada.`, 409, 'RNC_FECHADA')
  return r
}

// --- Secoes editadas pela Qualidade -------------------------------------------------------

const EDITAVEIS = {
  setorDeteccao: (v, r) => doConjunto(v, SETORES) ?? r.setorDeteccao,
  setorOrigem: (v, r) => doConjunto(v, SETORES_ORIGEM) ?? r.setorOrigem,
  produto: (v) => texto(v, 200),
  referencia: (v) => texto(v, 200),
  quantidade: (v) => numero(v),
  unidade: (v, r) => doConjunto(v, UNIDADES) ?? r.unidade,
  clienteFornecedor: (v) => texto(v, 200),
  origem: (v) => doConjunto(v, ORIGENS.map((o) => o.id)),
  origemOutra: (v) => texto(v, 200),
  gravidade: (v) => doConjunto(v, GRAVIDADES.map((g) => g.id)),
  reincidencia: (v) => ({ sim: simNao(v?.sim), rncAnterior: texto(v?.rncAnterior, 40) }),
  requisito: (v) => texto(v),
  encontrado: (v) => texto(v),
  evidencias: (v) => ({
    foto: Boolean(v?.foto),
    relatorio: Boolean(v?.relatorio),
    amostra: Boolean(v?.amostra),
    email: Boolean(v?.email),
    outra: Boolean(v?.outra),
    outraTexto: texto(v?.outraTexto, 200),
  }),
  disposicoes: (v) =>
    Object.fromEntries(
      DISPOSICOES.map(({ id }) => {
        const d = v?.[id] ?? {}
        return [id, { marcado: Boolean(d.marcado), quantidade: texto(d.quantidade, 40), responsavel: texto(d.responsavel, 120), data: data(d.data), aprovadoPor: texto(d.aprovadoPor, 120) }]
      }),
    ),
  outrosVerificados: (v) => doConjunto(v, ['SIM', 'NAO', 'NA']),
  custo: (v) => numero(v),
  custoLimite: (v) => numero(v),
  decisao: (v) => ({ tipo: doConjunto(v?.tipo, ['ACAO', 'CORRECAO']), responsavel: texto(v?.responsavel, 120), data: data(v?.data) }),
  equipe: (v) => texto(v, 500),
  porques: (v) => Array.from({ length: 5 }, (_, i) => texto(v?.[i], 500)),
  ishikawa: (v) => Object.fromEntries(ISHIKAWA.map(({ id }) => [id, { marcado: Boolean(v?.[id]?.marcado), descricao: texto(v?.[id]?.descricao, 500) }])),
  causaRaiz: (v) => texto(v),
  acoes: (v) =>
    (Array.isArray(v) ? v : []).slice(0, MAX_ACOES).map((a) => ({
      oque: texto(a?.oque, 500),
      porque: texto(a?.porque, 500),
      quem: texto(a?.quem, 120),
      onde: texto(a?.onde, 120),
      quando: data(a?.quando),
      como: texto(a?.como, 500),
      custo: numero(a?.custo),
      ok: Boolean(a?.ok),
    })),
  documentosAtualizar: (v) => texto(v, 500),
  verificacao: (v) => ({
    dataPrevista: data(v?.dataPrevista),
    data: data(v?.data),
    novaOcorrencia: simNao(v?.novaOcorrencia),
    rncNova: texto(v?.rncNova, 40),
    resultado: doConjunto(v?.resultado, ['EFICAZ', 'NAO_EFICAZ']),
    como: texto(v?.como),
  }),
  assinaturas: (v) =>
    Object.fromEntries(['responsavelAcoes', 'qualidade', 'aprovacao'].map((k) => [k, { nome: texto(v?.[k]?.nome, 120), data: data(v?.[k]?.data) }])),
}

// --- API do modulo ------------------------------------------------------------------------

export const rnc = {
  listar() {
    return itens.map(completa).sort((a, b) => b.abertaEm.localeCompare(a.abertaEm))
  },

  obter(id) {
    return completa(buscar(id))
  },

  /**
   * Abertura pelo operador. `pedido` ja vem resolvido do Nomus (ou null):
   * { codigo, cliente, cidade, itens: [...], item: o item escolhido (ou null) }.
   */
  abrir({ colaborador, pedido = null, setorDeteccao, setorOrigem, tipoProblema, quantidade, unidade, descricao, produto }, agora = new Date()) {
    if (!SETORES.includes(setorDeteccao)) throw new AppError('Escolha o setor que detectou o problema.', 400)
    if (!SETORES_ORIGEM.includes(setorOrigem)) throw new AppError('Escolha o setor de origem do problema (ou "Não sei").', 400)
    if (!TIPOS_PROBLEMA.includes(tipoProblema)) throw new AppError('Escolha o que aconteceu.', 400)
    const qtd = numero(quantidade)
    if (qtd == null || qtd <= 0) throw new AppError('Informe a quantidade afetada.', 400)
    if (!UNIDADES.includes(unidade)) throw new AppError('Escolha a unidade da quantidade.', 400)
    const relato = texto(descricao)
    if (!relato) throw new AppError('Descreva o que aconteceu.', 400)
    if (!pedido && !texto(produto, 200)) throw new AppError('Informe o número do pedido ou escreva o produto.', 400)
    const item = pedido?.item ?? null
    if (pedido && !item && !texto(produto, 200)) throw new AppError('Escolha o produto do pedido que tem o problema.', 400)

    const ano = agora.getFullYear()
    const sequencia = itens.reduce((max, i) => (i.ano === ano ? Math.max(max, i.sequencia) : max), 0) + 1
    const registro = {
      id: crypto.randomUUID(),
      sequencia,
      ano,
      numero: `RNC-${String(sequencia).padStart(3, '0')}/${ano}`,
      abertaEm: agora.toISOString(),
      emitente: { id: colaborador?.id ?? null, nome: colaborador?.nome ?? '', matricula: colaborador?.matricula ?? '' },
      setorDeteccao,
      setorOrigem,
      tipoProblema,
      pedido: pedido ? { codigo: pedido.codigo, cliente: pedido.cliente ?? null, cidade: pedido.cidade ?? null, item } : null,
      produto: item ? [item.descricao, item.medidas].filter(Boolean).join(' · ') : texto(produto, 200),
      referencia: pedido ? [pedido.codigo, item && `item ${item.item}`].filter(Boolean).join(' · ') : '',
      quantidade: qtd,
      unidade,
      clienteFornecedor: pedido ? [pedido.cliente, pedido.cidade].filter(Boolean).join(' · ') : '',
      origem: 'PRODUCAO',
      origemOutra: '',
      gravidade: null,
      reincidencia: { sim: null, rncAnterior: '' },
      requisito: '',
      encontrado: `${tipoProblema}. ${relato}`,
      evidencias: { foto: false, relatorio: false, amostra: false, email: false, outra: false, outraTexto: '' },
      fotos: [],
      disposicoes: EDITAVEIS.disposicoes({}),
      outrosVerificados: null,
      custo: null,
      custoLimite: null,
      decisao: EDITAVEIS.decisao({}),
      equipe: '',
      porques: EDITAVEIS.porques([]),
      ishikawa: EDITAVEIS.ishikawa({}),
      causaRaiz: '',
      acoes: [],
      documentosAtualizar: '',
      verificacao: EDITAVEIS.verificacao({}),
      assinaturas: EDITAVEIS.assinaturas({}),
      acoesConcluidasEm: null,
      encerradaEm: null,
      cancelada: null,
    }
    itens.push(registro)
    gravar()
    return completa(registro)
  },

  /** Tratativa: altera so os campos enviados (e so os editaveis). */
  atualizar(id, mudancas = {}, agora = new Date()) {
    const atual = buscarAberta(id)
    const novo = { ...atual }
    for (const [campo, limpar] of Object.entries(EDITAVEIS)) {
      if (mudancas[campo] !== undefined) novo[campo] = limpar(mudancas[campo], atual)
    }
    if (novo.decisao?.tipo === 'CORRECAO' && criteriosDeAcao(novo, itens).exige) {
      throw new AppError('Há critério da seção 04 que exige ação corretiva: não dá para escolher "Apenas correção".', 409, 'CRITERIO_EXIGE_ACAO')
    }
    const acoes = acoesValidas(novo)
    const concluidas = acoes.length > 0 && acoes.every((a) => a.ok)
    novo.acoesConcluidasEm = concluidas ? (atual.acoesConcluidasEm ?? agora.toISOString()) : null
    Object.assign(atual, novo)
    gravar()
    return completa(atual)
  },

  encerrar(id, { nome } = {}, agora = new Date()) {
    const r = buscarAberta(id)
    if (statusDe(r) !== 'ENCERRAMENTO') {
      throw new AppError(`A ${r.numero} ainda não pode ser encerrada: ${STATUS[statusDe(r)].toLowerCase()}.`, 409, 'RNC_INCOMPLETA')
    }
    // A decisao pode ter sido salva antes de a gravidade/custo mudarem: confere de novo.
    if (r.decisao.tipo === 'CORRECAO' && criteriosDeAcao(r, itens).exige) {
      throw new AppError('Há critério da seção 04 que exige ação corretiva antes de encerrar.', 409, 'CRITERIO_EXIGE_ACAO')
    }
    const aprovador = texto(nome, 120)
    if (!aprovador) throw new AppError('Informe quem aprova o encerramento.', 400)
    const faltam = pendenciasDe(r)
    if (faltam.length) {
      const resto = faltam.length > 5 ? ` e mais ${faltam.length - 5}` : ''
      throw new AppError(`Preencha os campos obrigatórios antes de encerrar: ${faltam.slice(0, 5).join('; ')}${resto}.`, 409, 'CAMPOS_OBRIGATORIOS')
    }
    const p = (n) => String(n).padStart(2, '0')
    r.assinaturas = { ...r.assinaturas, aprovacao: { nome: aprovador, data: `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}` } }
    r.encerradaEm = agora.toISOString()
    gravar()
    return completa(r)
  },

  /** Nao apaga: a RNC cancelada continua na lista com o motivo (e o numero nao e reusado). */
  cancelar(id, { motivo } = {}, agora = new Date()) {
    const r = buscarAberta(id)
    const porque = texto(motivo, 500)
    if (!porque) throw new AppError('Informe o motivo do cancelamento.', 400)
    r.cancelada = { em: agora.toISOString(), motivo: porque }
    gravar()
    return completa(r)
  },

  salvarFoto(id, bytes) {
    const r = buscarAberta(id)
    const jpeg = bytes?.[0] === 0xff && bytes?.[1] === 0xd8 && bytes?.[2] === 0xff
    const png = bytes?.[0] === 0x89 && bytes?.[1] === 0x50 && bytes?.[2] === 0x4e && bytes?.[3] === 0x47
    if (!jpeg && !png) throw new AppError('A foto precisa ser uma imagem JPG ou PNG.', 400, 'FOTO_INVALIDA')
    if (r.fotos.length >= MAX_FOTOS) throw new AppError(`Limite de ${MAX_FOTOS} fotos por RNC.`, 409, 'LIMITE_FOTOS')
    const arquivo = `${crypto.randomUUID()}.${jpeg ? 'jpg' : 'png'}`
    const pasta = path.join(PASTA_FOTOS, r.id)
    fs.mkdirSync(pasta, { recursive: true })
    fs.writeFileSync(path.join(pasta, arquivo), bytes)
    r.fotos.push(arquivo)
    r.evidencias = { ...r.evidencias, foto: true }
    gravar()
    return completa(r)
  },

  /** Caminho em disco de uma foto — so de nomes que constam no registro (nada vindo da URL vira caminho). */
  caminhoDaFoto(id, arquivo) {
    const r = buscar(id)
    const nome = r.fotos.find((f) => f === arquivo)
    if (!nome) throw new AppError('Foto não encontrada.', 404)
    return path.join(PASTA_FOTOS, r.id, nome)
  },
}
