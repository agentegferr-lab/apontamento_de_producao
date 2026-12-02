import test from 'node:test'
import assert from 'node:assert/strict'
import { MOTIVOS_LOCAIS, motivoLocalPorId, motivosDaTela, segmentosParaNomus } from './paradasLocais.js'

test('os dois motivos locais pedidos existem', () => {
  assert.deepEqual(MOTIVOS_LOCAIS.map((m) => m.nome), ['Pausa para refeição', 'Falta de material'])
  assert.equal(motivoLocalPorId('LOCAL-FALTA-MATERIAL').local, true)
  assert.equal(motivoLocalPorId('7'), null) // id do Nomus nao e local
})

test('motivosDaTela: motivos do Nomus primeiro, depois os locais', () => {
  const nomus = [{ id: 7, nome: 'Quebra de máquina', aptQtdProduzida: false }]
  const lista = motivosDaTela(nomus)
  assert.deepEqual(lista.map((m) => m.nome), ['Quebra de máquina', 'Pausa para refeição', 'Falta de material'])
  assert.equal(lista[0].local, undefined)
  assert.equal(lista[1].local, true)
  assert.equal(lista[1].aptQtdProduzida, false)
})

test('motivosDaTela: nao repete o que o Nomus ja tem (ignora acento e caixa)', () => {
  const nomus = [{ id: 9, nome: 'PAUSA PARA REFEICAO' }]
  assert.deepEqual(motivosDaTela(nomus).map((m) => m.nome), ['PAUSA PARA REFEICAO', 'Falta de material'])
})

test('segmentosParaNomus: pausa local fica de fora e o indice original e mantido', () => {
  const segs = [
    { tipo: 'PRODUCAO', inicio: '2026-12-02T08:00:00', fim: '2026-12-02T10:00:00' },
    { tipo: 'PARADA', local: true, inicio: '2026-12-02T10:00:00', fim: '2026-12-02T11:00:00' },
    { tipo: 'PRODUCAO', inicio: '2026-12-02T11:00:00', fim: '2026-12-02T12:00:00' },
    { tipo: 'PARADA', inicio: '2026-12-02T12:00:00', fim: '2026-12-02T12:30:00' }, // do Nomus: vai
  ]
  assert.deepEqual(segmentosParaNomus(segs).map(({ i }) => i), [0, 2, 3])
})

test('segmentosParaNomus: descarta duracao zero, mas manda um se todos forem zero', () => {
  const zero = (inicio) => ({ tipo: 'PRODUCAO', inicio, fim: inicio })
  const real = { tipo: 'PRODUCAO', inicio: '2026-12-02T08:00:00', fim: '2026-12-02T09:00:00' }
  assert.deepEqual(segmentosParaNomus([zero('2026-12-02T08:00:00'), real]).map(({ i }) => i), [1])
  const todos = [zero('2026-12-02T08:00:00'), { ...zero('2026-12-02T08:00:00'), local: true }, zero('2026-12-02T08:00:00')]
  assert.deepEqual(segmentosParaNomus(todos).map(({ i }) => i), [0])
})
