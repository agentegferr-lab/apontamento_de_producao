import test from 'node:test'
import assert from 'node:assert/strict'
import { filtrarItens, itemPeloCodigo, numeroDigitado, somarQuantidade, comUnidade } from './almoxCampos.js'

const itens = [
  { codigo: 'FIX-004', codigoNomus: '0505', nome: 'PARAFUSO 12 X 4" POLEGADAS AUTO-BROCANTE (TELHAS)', categoria: 'Fixadores', prateleira: 'A1' },
  { codigo: 'BOB-002', codigoNomus: '0612', nome: 'Bobina pré-pintada', categoria: 'Bobinas', prateleira: '' },
  { codigo: 'COL-001', codigoNomus: '0615', nome: 'Tubo de cola para telha', categoria: 'Cola', prateleira: 'B3' },
]

test('busca por pedacos de palavra, sem acento, codigo e prateleira', () => {
  const nomes = (f) => filtrarItens(itens, f).map((i) => i.codigo)
  assert.deepEqual(nomes({ busca: 'paraf 4' }), ['FIX-004'])
  assert.deepEqual(nomes({ busca: 'pre pintada' }), ['BOB-002'])
  assert.deepEqual(nomes({ busca: 'col-001' }), ['COL-001'])
  assert.deepEqual(nomes({ busca: 'prateleira b3' }), ['COL-001'])
  assert.deepEqual(nomes({ categoria: 'Bobinas' }), ['BOB-002'])
  assert.equal(nomes({}).length, 3)
})

test('etiqueta lida acha o item pelo codigo do app ou do Nomus', () => {
  assert.equal(itemPeloCodigo(itens, ' fix-004 ').codigo, 'FIX-004')
  assert.equal(itemPeloCodigo(itens, '0612').codigo, 'BOB-002')
  assert.equal(itemPeloCodigo(itens, 'paraf'), null)
  assert.equal(itemPeloCodigo(itens, ''), null)
})

test('quantidade digitada e atalhos +50/+100', () => {
  assert.equal(numeroDigitado('1.234,5'), 1234.5)
  assert.ok(Number.isNaN(numeroDigitado('')))
  assert.equal(somarQuantidade('', 100), '100')
  assert.equal(somarQuantidade('2,5', 1), '3,5')
  assert.equal(somarQuantidade('1', -1), '')
  assert.equal(somarQuantidade('1', -5), '')
})

test('unidade no plural', () => {
  assert.equal(comUnidade(1, 'bobina'), '1 bobina')
  assert.equal(comUnidade(3, 'bobina'), '3 bobinas')
  assert.equal(comUnidade(1500, 'un'), '1.500 un')
})
