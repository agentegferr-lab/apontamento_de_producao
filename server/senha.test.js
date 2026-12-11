import test from 'node:test'
import assert from 'node:assert/strict'
import { limparSenha } from './senha.js'

test('tira espacos e as aspas que o painel entrega junto do valor', () => {
  assert.equal(limparSenha('"Abc-Def47#"'), 'Abc-Def47#')
  assert.equal(limparSenha("'Abc'"), 'Abc')
  assert.equal(limparSenha('  Abc  '), 'Abc')
  assert.equal(limparSenha(undefined), '')
})

test('aspas no meio ou so de um lado fazem parte da senha', () => {
  assert.equal(limparSenha('a"b'), 'a"b')
  assert.equal(limparSenha('"abc'), '"abc')
  assert.equal(limparSenha('"'), '"')
})
