import { nomeCentro, ordenarColunas, parseDataNomus } from './kanban.js'
import { coresDaTinta } from './cores.js'

/**
 * Relatorio de producao por centro de trabalho (Corte, Pintura...) num periodo — separado
 * do kanban.js porque aquele monta o quadro ATUAL (o que falta fazer); este olha pro
 * HISTORICO ja apontado (o que ja foi feito), reaproveitando os mesmos helpers de data/centro.
 *
 * `quantidade` de um apontamento e o total daquele SEGMENTO — a API do Nomus manda tudo no
 * ULTIMO segmento de uma operacao (segmentos intermediarios, de pausa/retomada, vem com
 * quantidade 0 — ver server/index.js, POST /apontamentos) — entao somar `quantidade` de
 * todos os segmentos do periodo ja da o total certo, sem contar em dobro.
 *
 * Um apontamento conta pro dia em que TERMINOU (dataHoraFinal), nao em que comecou — e o
 * instante em que a quantidade foi de fato registrada. Um turno que atravessa a meia-noite
 * conta pro dia em que fechou o apontamento.
 */

function chaveDoDia(data) {
  const p = (n) => String(n).padStart(2, '0')
  return `${data.getFullYear()}-${p(data.getMonth() + 1)}-${p(data.getDate())}`
}

/** Texto cru do Nomus (ex. "1.805,61") -> numero, ou null se vazio/invalido. */
function numeroBr(texto) {
  if (texto == null || texto === '') return null
  const limpo = String(texto).trim().replace(/\./g, '').replace(',', '.')
  const n = Number(limpo)
  return Number.isFinite(n) ? n : null
}

const SEM_CENTRO = 'Sem centro de trabalho'

// A ordem usa a sigla (M2, UNID); o apontamento, o nome por extenso. Apontamento recem-gravado
// pelo terminal fica sem unidade ate o app reler o Nomus: vale a da ordem, senao ele some das somas.
const NOME_DA_UNIDADE = { M2: 'METRO QUADRADO', UNID: 'UNIDADE' }
function unidadeDaOrdem(sigla) {
  const s = sigla?.trim()
  return s ? (NOME_DA_UNIDADE[s.toUpperCase()] ?? s) : null
}

/**
 * @param pedidosPorOrdem  Map idOrdem -> {valorTotal, idPedido, ...} (ver server/pedidos.js). O
 *                         Nomus so da o valor do PEDIDO INTEIRO, nao por OS/etapa/centro — pra
 *                         estimar quanto cada apontamento "valeu", rateamos esse valor pela
 *                         quantidade: dentre tudo que o PEDIDO apontou no periodo (todas as OS,
 *                         centros e etapas), a fatia de cada apontamento e (quantidade dele /
 *                         quantidade total do pedido no periodo). Assim cada pedido entra UMA
 *                         vez no total, mesmo com varias OS (ratear por OS contava o pedido
 *                         inteiro em cada uma). E uma ESTIMATIVA, nao um valor exato do Nomus.
 */
export function montarRelatorioProducao({ operacoes, apontamentos, funcionarios = [], pedidosPorOrdem = new Map(), inicio, fim }) {
  const porOperacao = new Map(operacoes.map((o) => [Number(o.id), o]))
  const nomePorFuncionario = new Map(funcionarios.map((f) => [Number(f.id), f.nome]))
  const ordemCentros = ordenarColunas(operacoes)

  const doPeriodo = apontamentos.filter((a) => {
    const dataFim = parseDataNomus(a.dataHoraFinal)
    if (!dataFim) return false
    const chave = chaveDoDia(dataFim)
    return chave >= inicio && chave <= fim
  })

  // Base do rateio: quanto cada PEDIDO produziu no periodo, somando todas as OS, centros e
  // etapas — precisa vir pronto antes do loop principal. Sem o pedido identificado, vale a OS.
  const chaveRateio = (idOrdem) => pedidosPorOrdem.get(Number(idOrdem))?.idPedido ?? `os:${idOrdem}`
  const quantidadeNoPeriodo = new Map()
  for (const apt of doPeriodo) {
    const op = porOperacao.get(Number(apt.idOperacaoOrdem))
    const idOrdem = op?.idOrdem
    const quantidade = Number(apt.quantidade) || 0
    if (idOrdem == null || quantidade <= 0) continue
    quantidadeNoPeriodo.set(chaveRateio(idOrdem), (quantidadeNoPeriodo.get(chaveRateio(idOrdem)) ?? 0) + quantidade)
  }

  const porCentro = new Map()
  const detalhado = []

  for (const apt of doPeriodo) {
    const op = porOperacao.get(Number(apt.idOperacaoOrdem))
    const centro = op ? (nomeCentro(op.centroTrabalhoPlanejado) ?? SEM_CENTRO) : SEM_CENTRO
    const quantidade = Number(apt.quantidade) || 0
    const unidade = apt.unidadeMedida?.trim() || unidadeDaOrdem(pedidosPorOrdem.get(Number(op?.idOrdem))?.unidadeMedida)
    const dataInicial = parseDataNomus(apt.dataHoraInicial)
    const dataFinal = parseDataNomus(apt.dataHoraFinal)
    const duracaoMs = dataInicial && dataFinal ? Math.max(0, dataFinal.getTime() - dataInicial.getTime()) : 0

    const idOrdem = op?.idOrdem ?? null
    const valorTotalPedido = idOrdem != null ? numeroBr(pedidosPorOrdem.get(Number(idOrdem))?.valorTotal) : null
    const baseRateio = idOrdem != null ? quantidadeNoPeriodo.get(chaveRateio(idOrdem)) : null
    const valorProduzido =
      quantidade > 0 && valorTotalPedido != null && baseRateio > 0 ? (valorTotalPedido * quantidade) / baseRateio : null

    if (!porCentro.has(centro)) {
      porCentro.set(centro, { centro, quantidadePorUnidade: new Map(), ordens: new Set(), dias: new Set(), apontamentos: 0, tempoMs: 0, valorProduzido: 0 })
    }
    const agregado = porCentro.get(centro)
    agregado.apontamentos += 1
    agregado.dias.add(chaveDoDia(dataFinal)) // dia trabalhado = teve apontamento (pelo dia em que terminou)
    agregado.tempoMs += duracaoMs
    if (op) agregado.ordens.add(Number(op.idOrdem))
    if (quantidade > 0 && unidade) {
      agregado.quantidadePorUnidade.set(unidade, (agregado.quantidadePorUnidade.get(unidade) ?? 0) + quantidade)
    }
    if (valorProduzido != null) agregado.valorProduzido += valorProduzido

    const infoProduto = idOrdem != null ? pedidosPorOrdem.get(Number(idOrdem))?.infAdProduto ?? null : null

    detalhado.push({
      id: apt.id,
      centro,
      idOrdem: op?.idOrdem ?? null,
      nomeOrdem: op?.nomeOrdem ?? null,
      pedido: idOrdem != null ? pedidosPorOrdem.get(Number(idOrdem))?.pedido ?? null : null,
      operacao: op?.operacao ?? null,
      descricaoEtapa: op?.descricao ?? null,
      cores: coresDaTinta(infoProduto),
      infoProduto,
      quantidade: quantidade > 0 ? quantidade : null,
      unidadeMedida: quantidade > 0 ? unidade : null,
      funcionario: nomePorFuncionario.get(Number(apt.idFuncionario)) ?? null,
      dataHoraInicial: apt.dataHoraInicial,
      dataHoraFinal: apt.dataHoraFinal,
      duracaoMs,
      valorProduzido,
    })
  }

  const porCentroLista = [...porCentro.values()]
    .map((c) => ({
      centro: c.centro,
      apontamentos: c.apontamentos,
      ordens: c.ordens.size,
      dias: c.dias.size,
      tempoMs: c.tempoMs,
      quantidades: [...c.quantidadePorUnidade.entries()].map(([unidade, total]) => ({ unidade, total })),
      valorProduzido: c.valorProduzido > 0 ? c.valorProduzido : null,
    }))
    .sort((a, b) => {
      const pa = ordemCentros.indexOf(a.centro)
      const pb = ordemCentros.indexOf(b.centro)
      if (pa === -1 && pb === -1) return a.centro.localeCompare(b.centro)
      if (pa === -1) return 1
      if (pb === -1) return -1
      return pa - pb
    })

  detalhado.sort((a, b) => (b.dataHoraFinal ?? '').localeCompare(a.dataHoraFinal ?? '') || (b.id ?? 0) - (a.id ?? 0))

  return { porCentro: porCentroLista, detalhado, totalApontamentos: doPeriodo.length }
}
