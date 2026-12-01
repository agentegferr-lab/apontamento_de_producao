import test from 'node:test'
import assert from 'node:assert/strict'
import { somarLancamentosManuais } from './lancamentosManuais.js'

const LANCAMENTO = {
  data: '2026-11-20',
  pedido: 'PD 00001',
  ordem: 'OS 00001 - 001',
  idOrdem: 1,
  quantidade: 300,
  unidade: 'METRO QUADRADO',
  valor: 900,
  etapas: [
    { centro: 'CORTE', operacao: 10, descricao: 'Corte da telha' },
    { centro: 'EXPEDIÇÃO', operacao: 40, descricao: 'ESTOCAGEM' },
  ],
}

const relatorio = () => ({
  porCentro: [
    { centro: 'CORTE', apontamentos: 1, ordens: 1, dias: 1, tempoMs: 1000, quantidades: [{ unidade: 'METRO QUADRADO', total: 100 }], valorProduzido: 50 },
    { centro: 'LOGÍSTICA', apontamentos: 1, ordens: 1, dias: 1, tempoMs: 1000, quantidades: [{ unidade: 'UNIDADE', total: 2 }], valorProduzido: null },
  ],
  detalhado: [
    { id: 9, centro: 'LOGÍSTICA', idOrdem: 7, dataHoraFinal: '25/11/2026 10:00:00', quantidade: 2 },
    { id: 8, centro: 'CORTE', idOrdem: 7, dataHoraFinal: '20/11/2026 09:00:00', quantidade: 100 },
  ],
  totalApontamentos: 2,
})

test('soma quantidade, valor, ordens e dias no periodo que contem a data', () => {
  const r = somarLancamentosManuais(relatorio(), '2026-11-01', '2026-11-30', [LANCAMENTO])
  const corte = r.porCentro.find((c) => c.centro === 'CORTE')
  assert.deepEqual(corte.quantidades, [{ unidade: 'METRO QUADRADO', total: 400 }])
  assert.deepEqual([corte.apontamentos, corte.ordens, corte.dias, corte.valorProduzido], [2, 2, 1, 500]) // 20/11 ja era dia trabalhado
  const expedicao = r.porCentro.find((c) => c.centro === 'EXPEDIÇÃO')
  assert.deepEqual([expedicao.apontamentos, expedicao.ordens, expedicao.dias, expedicao.valorProduzido], [1, 1, 1, 450])
  assert.deepEqual(r.porCentro.map((c) => c.centro), ['CORTE', 'EXPEDIÇÃO', 'LOGÍSTICA'])
  assert.equal(r.totalApontamentos, 4)
  assert.deepEqual(r.detalhado.map((d) => d.dataHoraFinal.slice(0, 5)), ['25/11', '20/11', '20/11', '20/11'])
  assert.deepEqual(r.lancamentosManuais, [{ pedido: 'PD 00001', data: '2026-11-20', quantidade: 300, unidade: 'METRO QUADRADO', centros: ['CORTE', 'EXPEDIÇÃO'] }])
})

test('fora do periodo nao muda nada', () => {
  const original = relatorio()
  assert.equal(somarLancamentosManuais(original, '2026-12-01', '2026-12-31', [LANCAMENTO]), original)
})

test('nao altera o relatorio recebido', () => {
  const original = relatorio()
  somarLancamentosManuais(original, '2026-11-20', '2026-11-20', [LANCAMENTO])
  assert.deepEqual(original, relatorio())
})
