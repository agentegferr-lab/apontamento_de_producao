import test from 'node:test'
import assert from 'node:assert/strict'
import { PADROES, simbolosCode128B, largurasCode128 } from './codigoBarras.js'

test('tabela Code 128: 107 simbolos, cada um com 11 modulos (a parada com 13)', () => {
  assert.equal(PADROES.length, 107)
  PADROES.forEach((p, i) => {
    const soma = [...p].reduce((s, d) => s + Number(d), 0)
    assert.equal(soma, i === 106 ? 13 : 11, `simbolo ${i}`)
  })
  assert.equal(new Set(PADROES).size, 107) // nenhum repetido
})

test('simbolos: inicio B, valores ASCII-32, digito verificador e parada', () => {
  // "AB": A=33, B=34; verificador = (104 + 33*1 + 34*2) % 103 = 205 % 103 = 102
  assert.deepEqual(simbolosCode128B('AB'), [104, 33, 34, 102, 106])
  const s = simbolosCode128B('FIX-012')
  assert.equal(s[0], 104)
  assert.equal(s.at(-1), 106)
  assert.equal(s.length, 7 + 3)
})

test('larguras comecam e terminam em barra e recusam caractere fora do ASCII', () => {
  const l = largurasCode128('BOB-001')
  assert.equal(l.length % 2, 1) // impar: barra, espaco, ..., barra
  assert.throws(() => largurasCode128('Ç'), /não suportado/)
})
