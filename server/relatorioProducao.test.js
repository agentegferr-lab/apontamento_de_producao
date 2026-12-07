import test from 'node:test'
import assert from 'node:assert/strict'
import { montarRelatorioProducao } from './relatorioProducao.js'

const OPERACOES = [
  { id: 100, idOrdem: 1, nomeOrdem: 'OS 00001 - 001', operacao: 10, descricao: 'Corte da telha', centroTrabalhoPlanejado: 'CORTE' },
  { id: 101, idOrdem: 1, nomeOrdem: 'OS 00001 - 001', operacao: 20, descricao: 'Pintura', centroTrabalhoPlanejado: 'PINTURA' },
  { id: 102, idOrdem: 2, nomeOrdem: 'OS 00002 - 001', operacao: 10, descricao: 'Corte da telha', centroTrabalhoPlanejado: 'CORTE' },
]

const FUNCIONARIOS = [{ id: 3, nome: 'DIOGO RODRIGO ESPINDOLA FRANCO' }]

test('agrupa quantidade por centro de trabalho e por unidade, so contando apontamentos com quantidade > 0', () => {
  const apontamentos = [
    // segmento intermediario (pausa/retomada) — quantidade 0, nao entra na soma mas conta pro tempo/apontamentos.
    {
      id: 1,
      idOperacaoOrdem: 100,
      idFuncionario: 3,
      dataHoraInicial: '27/07/2026 08:00:00',
      dataHoraFinal: '27/07/2026 09:00:00',
      quantidade: '0.000000',
      unidadeMedida: 'METRO QUADRADO',
    },
    // segmento final — quantidade real.
    {
      id: 2,
      idOperacaoOrdem: 100,
      idFuncionario: 3,
      dataHoraInicial: '27/07/2026 09:00:00',
      dataHoraFinal: '27/07/2026 10:30:00',
      quantidade: '210.000000',
      unidadeMedida: 'METRO QUADRADO',
    },
    // outra ordem, mesmo centro (Corte).
    {
      id: 3,
      idOperacaoOrdem: 102,
      idFuncionario: 3,
      dataHoraInicial: '27/07/2026 11:00:00',
      dataHoraFinal: '27/07/2026 11:45:00',
      quantidade: '80.000000',
      unidadeMedida: 'METRO QUADRADO',
    },
    // Pintura.
    {
      id: 4,
      idOperacaoOrdem: 101,
      idFuncionario: 3,
      dataHoraInicial: '27/07/2026 13:00:00',
      dataHoraFinal: '27/07/2026 14:00:00',
      quantidade: '210.000000',
      unidadeMedida: 'METRO QUADRADO',
    },
  ]

  const r = montarRelatorioProducao({
    operacoes: OPERACOES,
    apontamentos,
    funcionarios: FUNCIONARIOS,
    inicio: '2026-07-27',
    fim: '2026-07-27',
  })

  assert.equal(r.totalApontamentos, 4)
  assert.deepEqual(
    r.porCentro.map((c) => c.centro),
    ['CORTE', 'PINTURA'], // ordem do fluxo fisico (operacao 10 antes de 20), nao alfabetica
  )

  const corte = r.porCentro.find((c) => c.centro === 'CORTE')
  assert.equal(corte.apontamentos, 3) // inclui o segmento de quantidade 0
  assert.equal(corte.ordens, 2) // OS 00001 e OS 00002
  assert.deepEqual(corte.quantidades, [{ unidade: 'METRO QUADRADO', total: 290 }]) // 210 + 80, NAO conta o segmento 0
  assert.equal(corte.tempoMs, (60 + 90 + 45) * 60_000)

  const pintura = r.porCentro.find((c) => c.centro === 'PINTURA')
  assert.deepEqual(pintura.quantidades, [{ unidade: 'METRO QUADRADO', total: 210 }])
})

test('valorProduzido: rateia o valor do pedido pela quantidade produzida, sem inflar entre centros', () => {
  // OS 1 (idOrdem 1) passa por Corte (210) e Pintura (210) no periodo — mesma quantidade em
  // cada etapa, como e comum numa linha de producao. Pedido vale 1.000,00.
  // OS 2 (idOrdem 2) so tem apontamento no Corte (80) — pedido vale 500,00, tudo pro Corte.
  const apontamentos = [
    { id: 2, idOperacaoOrdem: 100, idFuncionario: 3, dataHoraInicial: '27/07/2026 09:00:00', dataHoraFinal: '27/07/2026 10:30:00', quantidade: '210.000000', unidadeMedida: 'METRO QUADRADO' },
    { id: 3, idOperacaoOrdem: 102, idFuncionario: 3, dataHoraInicial: '27/07/2026 11:00:00', dataHoraFinal: '27/07/2026 11:45:00', quantidade: '80.000000', unidadeMedida: 'METRO QUADRADO' },
    { id: 4, idOperacaoOrdem: 101, idFuncionario: 3, dataHoraInicial: '27/07/2026 13:00:00', dataHoraFinal: '27/07/2026 14:00:00', quantidade: '210.000000', unidadeMedida: 'METRO QUADRADO' },
  ]
  const pedidosPorOrdem = new Map([
    [1, { valorTotal: '1.000,00' }],
    [2, { valorTotal: '500,00' }],
  ])

  const r = montarRelatorioProducao({ operacoes: OPERACOES, apontamentos, funcionarios: FUNCIONARIOS, pedidosPorOrdem, inicio: '2026-07-27', fim: '2026-07-27' })

  const corte = r.porCentro.find((c) => c.centro === 'CORTE')
  const pintura = r.porCentro.find((c) => c.centro === 'PINTURA')
  // Corte: metade do pedido 1 (500, porque Pintura ficou com a outra metade) + o pedido 2 inteiro (500).
  assert.equal(corte.valorProduzido, 1000)
  // Pintura: a outra metade do pedido 1.
  assert.equal(pintura.valorProduzido, 500)
  // Soma entre os centros bate exatamente com a soma dos dois pedidos (1000+500), sem inflar.
  assert.equal(corte.valorProduzido + pintura.valorProduzido, 1500)

  assert.equal(r.detalhado.find((d) => d.id === 2).valorProduzido, 500)
  assert.equal(r.detalhado.find((d) => d.id === 3).valorProduzido, 500)
  assert.equal(r.detalhado.find((d) => d.id === 4).valorProduzido, 500)
})

test('valorProduzido: null quando a OS nao tem pedido resolvido, ou quando o apontamento nao tem quantidade', () => {
  const apontamentos = [
    { id: 1, idOperacaoOrdem: 100, dataHoraInicial: '27/07/2026 08:00:00', dataHoraFinal: '27/07/2026 09:00:00', quantidade: '0.000000', unidadeMedida: 'METRO QUADRADO' },
    { id: 2, idOperacaoOrdem: 100, dataHoraInicial: '27/07/2026 09:00:00', dataHoraFinal: '27/07/2026 10:00:00', quantidade: '210.000000', unidadeMedida: 'METRO QUADRADO' },
  ]
  const semPedidos = montarRelatorioProducao({ operacoes: OPERACOES, apontamentos, inicio: '2026-07-27', fim: '2026-07-27' })
  assert.equal(semPedidos.detalhado.every((d) => d.valorProduzido === null), true)
  assert.equal(semPedidos.porCentro.find((c) => c.centro === 'CORTE').valorProduzido, null)
})

test('apontamento conta pro dia em que TERMINOU (dataHoraFinal), nao em que comecou', () => {
  const apontamentos = [
    {
      id: 1,
      idOperacaoOrdem: 100,
      idFuncionario: 3,
      dataHoraInicial: '27/07/2026 23:50:00',
      dataHoraFinal: '28/07/2026 00:10:00',
      quantidade: '50.000000',
      unidadeMedida: 'METRO QUADRADO',
    },
  ]
  const dia27 = montarRelatorioProducao({ operacoes: OPERACOES, apontamentos, inicio: '2026-07-27', fim: '2026-07-27' })
  assert.equal(dia27.totalApontamentos, 0)

  const dia28 = montarRelatorioProducao({ operacoes: OPERACOES, apontamentos, inicio: '2026-07-28', fim: '2026-07-28' })
  assert.equal(dia28.totalApontamentos, 1)
})

test('inicio/fim cobrindo varios dias soma tudo dentro do intervalo, inclusive nas pontas', () => {
  const apontamentos = [
    { id: 1, idOperacaoOrdem: 100, dataHoraInicial: '25/07/2026 08:00:00', dataHoraFinal: '25/07/2026 09:00:00', quantidade: '10', unidadeMedida: 'M2' },
    { id: 2, idOperacaoOrdem: 100, dataHoraInicial: '27/07/2026 08:00:00', dataHoraFinal: '27/07/2026 09:00:00', quantidade: '20', unidadeMedida: 'M2' },
    { id: 3, idOperacaoOrdem: 100, dataHoraInicial: '30/07/2026 08:00:00', dataHoraFinal: '30/07/2026 09:00:00', quantidade: '40', unidadeMedida: 'M2' },
  ]
  const r = montarRelatorioProducao({ operacoes: OPERACOES, apontamentos, inicio: '2026-07-25', fim: '2026-07-27' })
  assert.equal(r.totalApontamentos, 2)
  assert.deepEqual(r.porCentro[0].quantidades, [{ unidade: 'M2', total: 30 }])
})

test('apontamento sem operacao conhecida (idOperacaoOrdem nao bate) cai em "Sem centro de trabalho", nao quebra', () => {
  const apontamentos = [
    { id: 1, idOperacaoOrdem: 999999, dataHoraInicial: '27/07/2026 08:00:00', dataHoraFinal: '27/07/2026 09:00:00', quantidade: '10', unidadeMedida: 'M2' },
  ]
  const r = montarRelatorioProducao({ operacoes: OPERACOES, apontamentos, inicio: '2026-07-27', fim: '2026-07-27' })
  assert.equal(r.porCentro[0].centro, 'Sem centro de trabalho')
  assert.equal(r.porCentro[0].ordens, 0)
})

test('resolve nome do funcionario por idFuncionario no detalhado; sem funcionarios informados, fica null', () => {
  const apontamentos = [
    { id: 1, idOperacaoOrdem: 100, idFuncionario: 3, dataHoraInicial: '27/07/2026 08:00:00', dataHoraFinal: '27/07/2026 09:00:00', quantidade: '10', unidadeMedida: 'M2' },
  ]
  const comFuncionario = montarRelatorioProducao({ operacoes: OPERACOES, apontamentos, funcionarios: FUNCIONARIOS, inicio: '2026-07-27', fim: '2026-07-27' })
  assert.equal(comFuncionario.detalhado[0].funcionario, 'DIOGO RODRIGO ESPINDOLA FRANCO')

  const semFuncionario = montarRelatorioProducao({ operacoes: OPERACOES, apontamentos, inicio: '2026-07-27', fim: '2026-07-27' })
  assert.equal(semFuncionario.detalhado[0].funcionario, null)
})

test('detalhado vem ordenado do mais recente pro mais antigo (por dataHoraFinal)', () => {
  const apontamentos = [
    { id: 1, idOperacaoOrdem: 100, dataHoraInicial: '27/07/2026 08:00:00', dataHoraFinal: '27/07/2026 09:00:00', quantidade: '10', unidadeMedida: 'M2' },
    { id: 2, idOperacaoOrdem: 100, dataHoraInicial: '27/07/2026 10:00:00', dataHoraFinal: '27/07/2026 11:00:00', quantidade: '10', unidadeMedida: 'M2' },
  ]
  const r = montarRelatorioProducao({ operacoes: OPERACOES, apontamentos, inicio: '2026-07-27', fim: '2026-07-27' })
  assert.deepEqual(r.detalhado.map((d) => d.id), [2, 1])
})

test('sem apontamentos no periodo, devolve listas vazias sem quebrar', () => {
  const r = montarRelatorioProducao({ operacoes: OPERACOES, apontamentos: [], inicio: '2026-07-27', fim: '2026-07-27' })
  assert.deepEqual(r, { porCentro: [], detalhado: [], totalApontamentos: 0 })
})

test('dias trabalhados: conta os dias distintos com apontamento em cada centro', () => {
  const apt = (id, op, dia, hora) => ({
    id,
    idOperacaoOrdem: op,
    idFuncionario: 3,
    dataHoraInicial: `${dia}/07/2026 ${hora}:00:00`,
    dataHoraFinal: `${dia}/07/2026 ${hora}:30:00`,
    quantidade: '10.000000',
    unidadeMedida: 'METRO QUADRADO',
  })
  const r = montarRelatorioProducao({
    operacoes: OPERACOES,
    apontamentos: [apt(1, 100, '27', '09'), apt(2, 102, '27', '11'), apt(3, 100, '28', '09'), apt(4, 100, '30', '09'), apt(5, 101, '28', '13')],
    funcionarios: FUNCIONARIOS,
    inicio: '2026-07-01',
    fim: '2026-07-31',
  })
  assert.equal(r.porCentro.find((c) => c.centro === 'CORTE').dias, 3) // 27, 28 e 30 (dois apontamentos no 27 contam 1 dia)
  assert.equal(r.porCentro.find((c) => c.centro === 'PINTURA').dias, 1)
})

test('pedido com duas OS entra uma vez so no valor total', () => {
  const operacoes = [
    { id: 1, idOrdem: 10, nomeOrdem: 'OS A', centroTrabalhoPlanejado: 'EXPEDIÇÃO' },
    { id: 2, idOrdem: 11, nomeOrdem: 'OS B', centroTrabalhoPlanejado: 'EXPEDIÇÃO' },
  ]
  const apontamento = (id, idOperacaoOrdem, quantidade) => ({ id, idOperacaoOrdem, quantidade, unidadeMedida: 'METRO QUADRADO', dataHoraInicial: '07/12/2026 08:00:00', dataHoraFinal: '07/12/2026 09:00:00' })
  const pedido = { idPedido: 99, pedido: 'PD 1', valorTotal: '1.000,00' }
  const r = montarRelatorioProducao({
    operacoes,
    apontamentos: [apontamento(1, 1, 60), apontamento(2, 2, 40)],
    pedidosPorOrdem: new Map([[10, pedido], [11, pedido]]),
    inicio: '2026-12-07',
    fim: '2026-12-07',
  })
  assert.equal(r.porCentro[0].valorProduzido, 1000)
  assert.deepEqual(r.detalhado.map((d) => d.valorProduzido).sort((a, b) => a - b), [400, 600])
})

test('apontamento ainda sem unidade usa a da ordem e entra na soma de m²', () => {
  const apontamento = (id, quantidade, unidadeMedida) => ({ id, idOperacaoOrdem: 1, quantidade, unidadeMedida, dataHoraInicial: '07/12/2026 08:00:00', dataHoraFinal: '07/12/2026 09:00:00' })
  const r = montarRelatorioProducao({
    operacoes: [{ id: 1, idOrdem: 10, nomeOrdem: 'OS A', centroTrabalhoPlanejado: 'CORTE' }],
    apontamentos: [apontamento(1, 89.6, 'METRO QUADRADO'), apontamento(2, 121.8, ''), apontamento(3, 10, null)],
    pedidosPorOrdem: new Map([[10, { unidadeMedida: 'M2' }]]),
    inicio: '2026-12-07',
    fim: '2026-12-07',
  })
  assert.equal(r.porCentro[0].quantidades.length, 1)
  assert.equal(r.porCentro[0].quantidades[0].unidade, 'METRO QUADRADO')
  assert.ok(Math.abs(r.porCentro[0].quantidades[0].total - 221.4) < 1e-9)
})
