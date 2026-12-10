import test from 'node:test'
import assert from 'node:assert/strict'
import {
  intervaloDoPeriodo,
  navegarPeriodo,
  formatarDuracao,
  gerarCsvRelatorioProducao,
  quantidadePrincipal,
  calcularTendencia,
  chaveDoDiaNomus,
  ultimosDias,
  serieDiariaPorCentro,
  paginar,
  corDoCentro,
  somarValorProduzido,
  diasDoPeriodo,
  serieAcumuladaPorPeriodo,
  serieMensalDoAno,
  maximoRedondo,
  abreviarNumero,
} from './producaoCampos.js'

// 2026-07-25 e sabado.
const REFERENCIA = new Date(2026, 6, 25)

test('intervaloDoPeriodo "dia": inicio e fim iguais', () => {
  const { inicio, fim } = intervaloDoPeriodo('dia', REFERENCIA)
  assert.equal(inicio, '2026-07-25')
  assert.equal(fim, '2026-07-25')
})

test('intervaloDoPeriodo "semana": domingo a sabado, rotulo por extenso', () => {
  const { inicio, fim, rotulo } = intervaloDoPeriodo('semana', REFERENCIA)
  assert.equal(inicio, '2026-07-19')
  assert.equal(fim, '2026-07-25')
  assert.equal(rotulo, '19 de julho a 25 de julho de 2026')
})

test('intervaloDoPeriodo "mes": mes calendario inteiro', () => {
  const { inicio, fim, rotulo } = intervaloDoPeriodo('mes', REFERENCIA)
  assert.equal(inicio, '2026-07-01')
  assert.equal(fim, '2026-07-31')
  assert.equal(rotulo, 'julho de 2026')
})

test('navegarPeriodo anda 1 dia/semana/mes por vez', () => {
  assert.equal(navegarPeriodo('dia', REFERENCIA, 1).getDate(), 26)
  assert.equal(navegarPeriodo('semana', REFERENCIA, -1).getDate(), 18)
  assert.equal(navegarPeriodo('mes', REFERENCIA, 1).getMonth(), 7)
})

test('formatarDuracao: minutos, horas exatas e horas com minutos', () => {
  assert.equal(formatarDuracao(45 * 60_000), '45min')
  assert.equal(formatarDuracao(2 * 60 * 60_000), '2h')
  assert.equal(formatarDuracao(90 * 60_000), '1h30')
  assert.equal(formatarDuracao(0), '0min')
})

test('gerarCsvRelatorioProducao: BOM + cabecalho + linha formatada', () => {
  const csv = gerarCsvRelatorioProducao([
    {
      dataHoraFinal: '27/07/2026 17:53:07',
      centro: 'CORTE',
      nomeOrdem: 'OS 01632 - 001',
      descricaoEtapa: 'Corte da telha',
      quantidade: 210,
      unidadeMedida: 'METRO QUADRADO',
      funcionario: 'DIOGO RODRIGO ESPINDOLA FRANCO',
      duracaoMs: 919_000,
      valorProduzido: 1234.5,
      cores: ['Branco', 'Grafite'],
      infoProduto: 'branco interno\ne grafite externo',
    },
  ])
  assert.ok(csv.startsWith('﻿'))
  const linhas = csv.slice(1).split('\r\n')
  assert.equal(linhas[0], 'Data/hora final;Centro de trabalho;OS;Etapa;Quantidade;Unidade;Colaborador;Duração;Valor estimado (R$);Cor;Informações do produto')
  assert.equal(
    linhas[1],
    '27/07/2026 17:53:07;CORTE;OS 01632 - 001;Corte da telha;210;METRO QUADRADO;DIOGO RODRIGO ESPINDOLA FRANCO;15min;1234,50;Branco, Grafite;branco interno e grafite externo',
  )
})

test('gerarCsvRelatorioProducao: quantidade e valor null viram campo vazio, nao "null"', () => {
  const csv = gerarCsvRelatorioProducao([
    { dataHoraFinal: '27/07/2026 17:37:48', centro: 'CORTE', nomeOrdem: 'OS 01632 - 001', descricaoEtapa: 'Corte', quantidade: null, unidadeMedida: null, funcionario: null, duracaoMs: 60_000, valorProduzido: null },
  ])
  const linha = csv.slice(1).split('\r\n')[1]
  assert.equal(linha, '27/07/2026 17:37:48;CORTE;OS 01632 - 001;Corte;;;;1min;;;')
})

test('quantidadePrincipal escolhe a unidade de maior total; lista vazia devolve null', () => {
  assert.deepEqual(
    quantidadePrincipal([{ unidade: 'UNIDADE', total: 5 }, { unidade: 'METRO QUADRADO', total: 300 }]),
    { unidade: 'METRO QUADRADO', total: 300 },
  )
  assert.equal(quantidadePrincipal([]), null)
  assert.equal(quantidadePrincipal(undefined), null)
})

test('calcularTendencia: alta, baixa, estavel, novo e os dois zerados', () => {
  assert.deepEqual(calcularTendencia(110, 100), { percentual: 10, direcao: 'alta' })
  assert.deepEqual(calcularTendencia(90, 100), { percentual: -10, direcao: 'baixa' })
  assert.deepEqual(calcularTendencia(100.2, 100), { percentual: 0, direcao: 'estavel' }) // < 0.5%
  assert.deepEqual(calcularTendencia(50, 0), { percentual: null, direcao: 'novo' })
  assert.deepEqual(calcularTendencia(0, 0), { percentual: 0, direcao: 'estavel' })
})

test('chaveDoDiaNomus converte "DD/MM/AAAA HH:mm:ss" pra "AAAA-MM-DD"', () => {
  assert.equal(chaveDoDiaNomus('27/07/2026 17:53:07'), '2026-07-27')
  assert.equal(chaveDoDiaNomus('01/01/2027 00:00:00'), '2027-01-01')
})

test('ultimosDias devolve N chaves terminando (inclusive) na data dada, em ordem crescente', () => {
  assert.deepEqual(ultimosDias('2026-07-27', 5), [
    '2026-07-23', '2026-07-24', '2026-07-25', '2026-07-26', '2026-07-27',
  ])
})

test('ultimosDias atravessa virada de mes/ano corretamente', () => {
  assert.deepEqual(ultimosDias('2027-01-01', 3), ['2026-12-30', '2026-12-31', '2027-01-01'])
})

test('serieDiariaPorCentro soma so o centro pedido, zera dias sem apontamento, ignora quantidade null', () => {
  const detalhado = [
    { centro: 'CORTE', quantidade: 100, dataHoraFinal: '25/07/2026 10:00:00' },
    { centro: 'CORTE', quantidade: 50, dataHoraFinal: '25/07/2026 15:00:00' },
    { centro: 'PINTURA', quantidade: 999, dataHoraFinal: '25/07/2026 10:00:00' },
    { centro: 'CORTE', quantidade: null, dataHoraFinal: '26/07/2026 10:00:00' },
  ]
  const dias = ['2026-07-24', '2026-07-25', '2026-07-26']
  assert.deepEqual(serieDiariaPorCentro(detalhado, 'CORTE', dias), [0, 150, 0])
})

test('paginar fatia a lista e ajusta pagina fora do intervalo', () => {
  const itens = Array.from({ length: 25 }, (_, i) => i)
  assert.deepEqual(paginar(itens, 1, 10), { pagina: 1, totalPaginas: 3, total: 25, itens: itens.slice(0, 10) })
  assert.equal(paginar(itens, 99, 10).pagina, 3)
})

test('somarValorProduzido: soma so os centros com valor resolvido; null quando nenhum tem', () => {
  assert.equal(
    somarValorProduzido([{ centro: 'CORTE', valorProduzido: 500 }, { centro: 'PINTURA', valorProduzido: 300 }]),
    800,
  )
  assert.equal(
    somarValorProduzido([{ centro: 'CORTE', valorProduzido: 500 }, { centro: 'SEM PEDIDO', valorProduzido: null }]),
    500,
  )
  assert.equal(somarValorProduzido([{ centro: 'CORTE', valorProduzido: null }]), null)
  assert.equal(somarValorProduzido([]), null)
  assert.equal(somarValorProduzido(undefined), null)
})

test('corDoCentro e deterministico e ciclico', () => {
  assert.equal(corDoCentro(0), corDoCentro(8)) // ciclo de 8 cores
  assert.equal(typeof corDoCentro(2), 'string')
})

const apt = (centro, dataHora, quantidade, extra = {}) => ({ centro, dataHoraFinal: dataHora, quantidade, unidadeMedida: 'METRO QUADRADO', valorProduzido: null, ...extra })

test('diasDoPeriodo: inclusivo nas duas pontas', () => {
  assert.deepEqual(diasDoPeriodo('2026-10-30', '2026-11-02'), ['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02'])
})

test('serieAcumuladaPorPeriodo (mes): acumula por dia e corta no futuro', () => {
  const detalhado = [
    apt('CORTE', '01/10/2026 10:00:00', 100),
    apt('CORTE', '01/10/2026 15:00:00', 50),
    apt('CORTE', '03/10/2026 09:00:00', 200),
    apt('PINTURA', '02/10/2026 09:00:00', 999),
  ]
  const r = serieAcumuladaPorPeriodo(detalhado, {
    centro: 'CORTE',
    inicio: '2026-10-01',
    fim: '2026-10-05',
    modo: 'mes',
    agora: new Date(2026, 9, 4, 12),
  })
  assert.deepEqual(r.rotulos, ['1', '2', '3', '4', '5'])
  assert.deepEqual(r.pontos, [150, 150, 350, 350, null])
})

test('serieAcumuladaPorPeriodo: centro vazio soma todos; unidade diferente fica de fora', () => {
  const detalhado = [
    apt('CORTE', '01/10/2026 10:00:00', 100),
    apt('PINTURA', '01/10/2026 11:00:00', 40),
    apt('CORTE', '01/10/2026 12:00:00', 7, { unidadeMedida: 'UNIDADE' }),
  ]
  const r = serieAcumuladaPorPeriodo(detalhado, {
    inicio: '2026-10-01',
    fim: '2026-10-01',
    modo: 'semana',
    unidade: 'METRO QUADRADO',
    agora: new Date(2026, 9, 9),
  })
  assert.deepEqual(r.pontos, [140])
})

test('serieAcumuladaPorPeriodo (dia): uma coluna por hora, parando na hora atual', () => {
  const detalhado = [apt('CORTE', '09/10/2026 08:10:00', 30), apt('CORTE', '09/10/2026 10:50:00', 20)]
  const r = serieAcumuladaPorPeriodo(detalhado, {
    centro: 'CORTE',
    inicio: '2026-10-09',
    fim: '2026-10-09',
    modo: 'dia',
    agora: new Date(2026, 9, 9, 11, 30),
  })
  assert.equal(r.rotulos[0], '6h')
  assert.equal(r.rotulos.at(-1), '18h')
  assert.equal(r.pontos[r.rotulos.indexOf('7h')], 0)
  assert.equal(r.pontos[r.rotulos.indexOf('8h')], 30)
  assert.equal(r.pontos[r.rotulos.indexOf('11h')], 50)
  assert.equal(r.pontos[r.rotulos.indexOf('12h')], null)
})

test('serieAcumuladaPorPeriodo (moeda): soma valorProduzido e ignora o que nao tem valor', () => {
  const detalhado = [
    { centro: 'LOGÍSTICA', dataHoraFinal: '01/10/2026 10:00:00', quantidade: 5, unidadeMedida: 'M2', valorProduzido: 1000 },
    { centro: 'LOGÍSTICA', dataHoraFinal: '01/10/2026 11:00:00', quantidade: 5, unidadeMedida: 'M2', valorProduzido: null },
  ]
  const r = serieAcumuladaPorPeriodo(detalhado, { centro: 'LOGÍSTICA', inicio: '2026-10-01', fim: '2026-10-02', modo: 'semana', tipo: 'moeda', agora: new Date(2026, 9, 9) })
  assert.deepEqual(r.pontos, [1000, 1000])
})

test('maximoRedondo e abreviarNumero', () => {
  assert.equal(maximoRedondo(0), 1)
  assert.equal(maximoRedondo(37), 50)
  assert.equal(maximoRedondo(45_000), 50_000)
  assert.equal(maximoRedondo(2_400_000), 2_500_000)
  assert.equal(abreviarNumero(45_000), '45 mil')
  assert.equal(abreviarNumero(2_400_000), '2,4 mi')
  assert.equal(abreviarNumero(750), '750')
})

test('serieMensalDoAno: soma por mes, ignora outro ano e outra unidade, e para no mes atual', () => {
  const detalhado = [
    apt('CORTE', '10/01/2026 10:00:00', 100),
    apt('CORTE', '25/01/2026 10:00:00', 50),
    apt('CORTE', '03/03/2026 10:00:00', 70),
    apt('CORTE', '03/03/2025 10:00:00', 999),
    apt('CORTE', '04/03/2026 10:00:00', 5, { unidadeMedida: 'UNIDADE' }),
    apt('PINTURA', '05/02/2026 10:00:00', 40),
  ]
  const r = serieMensalDoAno(detalhado, { centro: 'CORTE', ano: 2026, unidade: 'METRO QUADRADO', agora: new Date(2026, 3, 15) })
  assert.equal(r.rotulos.length, 12)
  assert.deepEqual(r.pontos.slice(0, 5), [150, 0, 70, 0, null])
  assert.equal(r.pontos[11], null)
})

test('serieMensalDoAno: ano passado inteiro e todos os centros; moeda soma valorProduzido', () => {
  const detalhado = [
    apt('CORTE', '10/12/2025 10:00:00', 10),
    apt('PINTURA', '11/12/2025 10:00:00', 20),
    { centro: 'LOGÍSTICA', dataHoraFinal: '12/12/2025 10:00:00', quantidade: 3, unidadeMedida: 'M2', valorProduzido: 500 },
  ]
  const todos = serieMensalDoAno(detalhado, { ano: 2025, unidade: 'METRO QUADRADO', agora: new Date(2026, 3, 15) })
  assert.equal(todos.pontos[11], 30)
  assert.ok(todos.pontos.every((p) => p != null))
  const moeda = serieMensalDoAno(detalhado, { centro: 'LOGÍSTICA', ano: 2025, tipo: 'moeda', agora: new Date(2026, 3, 15) })
  assert.equal(moeda.pontos[11], 500)
})

test('gerarCsvRelatorioProducao: sem pausas o CSV nao muda; com pausas ganha resumo e detalhe', () => {
  const sem = gerarCsvRelatorioProducao([])
  assert.equal(gerarCsvRelatorioProducao([], { lista: [], resumo: null }), sem)

  const pausas = {
    lista: [
      { data: '2026-12-02', inicio: '2026-12-02T10:00:00', fim: '2026-12-02T10:45:00', duracaoMs: 45 * 60_000, motivo: 'Falta de material', local: true, nomeOrdem: 'OS 1', etapa: 'Colagem', recurso: 'Secção de Colagem', funcionario: { nome: 'Ana' } },
      { data: '2026-12-02', inicio: '2026-12-02T14:00:00', fim: '2026-12-02T14:20:00', duracaoMs: 20 * 60_000, motivo: 'Setup', local: false, nomeOrdem: 'OS 2', etapa: 'Corte', recurso: 'TR40', funcionario: { nome: 'Bia' } },
    ],
    resumo: {
      total: { pausas: 2, tempoMs: 65 * 60_000 },
      porMotivo: [
        { motivo: 'Falta de material', local: true, pausas: 1, tempoMs: 45 * 60_000 },
        { motivo: 'Setup', local: false, pausas: 1, tempoMs: 20 * 60_000 },
      ],
    },
  }
  const linhas = gerarCsvRelatorioProducao([], pausas).slice(1).split('\r\n')
  const i = linhas.indexOf('Pausas do período — resumo por motivo')
  assert.ok(i > 0)
  assert.equal(linhas[i - 1], '') // linha em branco separando do bloco anterior
  assert.equal(linhas[i + 2], 'Falta de material;Só no app;1;45min;45;69,2')
  assert.equal(linhas[i + 4], 'Total;;2;1h05;65;')
  const d = linhas.indexOf('Pausas do período — detalhe')
  assert.equal(linhas[d + 2], '02/12/2026;10:00;10:45;45min;45;Falta de material;Só no app;OS 1;Colagem;Secção de Colagem;Ana')
  assert.equal(linhas.at(-1), '02/12/2026;14:00;14:20;20min;20;Setup;Nomus;OS 2;Corte;TR40;Bia')
})
