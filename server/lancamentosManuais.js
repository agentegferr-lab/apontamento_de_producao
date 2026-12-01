/**
 * Producao que aconteceu mas nao foi apontada no Nomus, informada pela GFERRO para fechar o mes. Soma no Relatorio de
 * Producao (tela, CSV, PDF) e, quando tem `entrega`, tambem em Entregas (lista, metragem por tipo e relatorios) — e em
 * quem le GET /api/relatorio-producao e GET /api/entregas, como a intranet. Nao grava nada no Nomus nem em dados/, e a
 * ordem continua no quadro como estava. Se a mesma producao for apontada ou entregue depois, informe so o que falta (ou
 * retire o lancamento daqui) para ela nao contar duas vezes.
 */
export const LANCAMENTOS_MANUAIS = [
  {
    data: '2026-11-20', // dia em que conta na producao
    pedido: 'PD 02396',
    ordem: 'OS 03186 - 001',
    idOrdem: 3192,
    quantidade: 3120, // de 4.002 do pedido, na mesma unidade da ordem no Nomus
    unidade: 'METRO QUADRADO',
    valor: 90480, // 3.120 x R$ 29,00 (R$ 116.058,00 / 4.002), repartido igualmente entre as etapas
    etapas: [
      { centro: 'CORTE', operacao: 10, descricao: 'Corte da telha' },
      { centro: 'EXPEDIÇÃO', operacao: 40, descricao: 'ESTOCAGEM' },
      { centro: 'LOGÍSTICA', operacao: 50, descricao: 'LOGÍSTICA - EM TRÂNSITO' },
    ],
    entrega: { cliente: 'CARDOZO EPI SOROCABA EIRELI' }, // conta tambem como entregue no mesmo dia
  },
]

const numeroDoPedido = (pedido) => Number(String(pedido ?? '').replace(/\D/g, ''))

/**
 * Os lancamentos manuais que sao entregas, no formato de server/entregas.js (sem motorista nem caminhao). Fica de fora o
 * que alguem ja lancou na tela (mesmo pedido e mesma metragem), para nao contar duas vezes.
 */
export function entregasManuais(registradas = [], lancamentos = LANCAMENTOS_MANUAIS) {
  return lancamentos
    .filter((l) => l.entrega)
    .filter((l) => !registradas.some((r) => numeroDoPedido(r.pedido) === numeroDoPedido(l.pedido) && r.metragem === l.quantidade))
    .map((l) => ({
      id: `manual-${numeroDoPedido(l.pedido)}-${l.data}`,
      manual: true,
      motoristaId: null,
      caminhaoId: null,
      motorista: 'Lançamento manual',
      pedido: l.pedido,
      metragem: l.quantidade,
      valor: l.valor,
      cliente: l.entrega.cliente ?? null,
      data: l.data,
      criadoEm: `${l.data}T12:00:00.000Z`,
    }))
}

// Ordem do fluxo fisico, so pra encaixar um centro que o periodo ainda nao tinha.
const ORDEM_DOS_CENTROS = ['CORTE', 'CORTE/DOBRA', 'PINTURA', 'COLAGEM', 'EXPEDIÇÃO', 'LOGÍSTICA']
const posicaoDoCentro = (centro) => {
  const posicao = ORDEM_DOS_CENTROS.indexOf(centro)
  return posicao === -1 ? ORDEM_DOS_CENTROS.length : posicao
}

const dataBr = (iso) => iso.split('-').reverse().join('/')
/** "20/11/2026 14:03:02" -> "2026-11-20". */
const diaDoApontamento = (dataHora) => String(dataHora ?? '').slice(0, 10).split('/').reverse().join('-')

/** Devolve um relatorio novo (o recebido nao e alterado) ja com os lancamentos manuais do periodo. */
export function somarLancamentosManuais(relatorio, inicio, fim, lancamentos = LANCAMENTOS_MANUAIS) {
  const doPeriodo = lancamentos.filter((l) => l.data >= inicio && l.data <= fim)
  if (doPeriodo.length === 0) return relatorio

  const porCentro = relatorio.porCentro.map((c) => ({ ...c, quantidades: c.quantidades.map((q) => ({ ...q })) }))
  const detalhado = [...relatorio.detalhado]
  let id = 0 // negativo: nao se confunde com os apontamentos do Nomus

  for (const lancamento of doPeriodo) {
    const valorPorEtapa = lancamento.valor / lancamento.etapas.length
    for (const etapa of lancamento.etapas) {
      let centro = porCentro.find((c) => c.centro === etapa.centro)
      if (!centro) {
        centro = { centro: etapa.centro, apontamentos: 0, ordens: 0, dias: 0, tempoMs: 0, quantidades: [], valorProduzido: null }
        const seguinte = porCentro.findIndex((c) => posicaoDoCentro(c.centro) > posicaoDoCentro(etapa.centro))
        porCentro.splice(seguinte === -1 ? porCentro.length : seguinte, 0, centro)
      }
      const doCentro = detalhado.filter((d) => d.centro === etapa.centro)
      centro.apontamentos += 1
      if (!doCentro.some((d) => d.idOrdem === lancamento.idOrdem)) centro.ordens += 1
      if (!doCentro.some((d) => diaDoApontamento(d.dataHoraFinal) === lancamento.data)) centro.dias += 1
      const quantidade = centro.quantidades.find((q) => q.unidade === lancamento.unidade)
      if (quantidade) quantidade.total += lancamento.quantidade
      else centro.quantidades.push({ unidade: lancamento.unidade, total: lancamento.quantidade })
      centro.valorProduzido = (centro.valorProduzido ?? 0) + valorPorEtapa

      const apontamento = {
        id: --id,
        centro: etapa.centro,
        idOrdem: lancamento.idOrdem,
        nomeOrdem: lancamento.ordem,
        pedido: lancamento.pedido,
        operacao: etapa.operacao,
        descricaoEtapa: etapa.descricao,
        quantidade: lancamento.quantidade,
        unidadeMedida: lancamento.unidade,
        funcionario: 'Lançamento manual',
        dataHoraInicial: dataBr(lancamento.data),
        dataHoraFinal: dataBr(lancamento.data),
        duracaoMs: 0,
        valorProduzido: valorPorEtapa,
      }
      // A lista vem do mais recente para o mais antigo.
      const anterior = detalhado.findIndex((d) => diaDoApontamento(d.dataHoraFinal) <= lancamento.data)
      detalhado.splice(anterior === -1 ? detalhado.length : anterior, 0, apontamento)
    }
  }

  return {
    ...relatorio,
    porCentro,
    detalhado,
    totalApontamentos: relatorio.totalApontamentos - id,
    lancamentosManuais: doPeriodo.map((l) => ({
      pedido: l.pedido,
      data: l.data,
      quantidade: l.quantidade,
      unidade: l.unidade,
      centros: l.etapas.map((etapa) => etapa.centro),
    })),
  }
}
