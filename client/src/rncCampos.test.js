import test from 'node:test'
import assert from 'node:assert/strict'
import { definir, filtrarRncs, medidasReduzidas } from './rncCampos.js'

test('definir troca um valor aninhado sem mexer no original (objetos e listas)', () => {
  const r = { decisao: { tipo: null }, acoes: [{ oque: 'a' }] }
  const n = definir(definir(r, ['decisao', 'tipo'], 'ACAO'), ['acoes', 0, 'oque'], 'b')
  assert.equal(n.decisao.tipo, 'ACAO')
  assert.equal(n.acoes[0].oque, 'b')
  assert.ok(Array.isArray(n.acoes))
  assert.equal(r.decisao.tipo, null)
  assert.equal(r.acoes[0].oque, 'a')
})

test('filtro da lista: abertas, atrasadas, setor e busca', () => {
  const lista = [
    { numero: 'RNC-001/2026', status: 'ABERTA', atrasada: true, setorOrigem: 'Pintura', produto: 'TELHA' },
    { numero: 'RNC-002/2026', status: 'ENCERRADA', atrasada: false, setorOrigem: 'Corte' },
    { numero: 'RNC-003/2026', status: 'ACAO', atrasada: false, setorOrigem: 'Corte' },
  ]
  const nums = (f) => filtrarRncs(lista, f).map((r) => r.numero.slice(4, 7))
  assert.deepEqual(nums({}), ['001', '003'])
  assert.deepEqual(nums({ status: 'todas' }), ['001', '002', '003'])
  assert.deepEqual(nums({ status: 'atrasadas' }), ['001'])
  assert.deepEqual(nums({ status: 'ENCERRADA' }), ['002'])
  assert.deepEqual(nums({ setor: 'Corte' }), ['003'])
  assert.deepEqual(nums({ busca: 'telha' }), ['001'])
})

test('foto grande e reduzida mantendo a proporcao; pequena fica como esta', () => {
  assert.deepEqual(medidasReduzidas(4000, 3000), { largura: 1600, altura: 1200 })
  assert.deepEqual(medidasReduzidas(800, 600), { largura: 800, altura: 600 })
})
