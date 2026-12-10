import test from 'node:test'
import assert from 'node:assert/strict'
import { coresDaTinta } from './cores.js'

// Textos como sao digitados no Nomus.
test('reconhece a cor no texto livre da ordem', () => {
  const casos = [
    ['26 telhas de 4,5 metros\r\nPintura externa branca', ['Branco']],
    ['28 X 4,750 BANCO INTERNO E GRAFITE EXTERNA', ['Branco', 'Grafite']],
    [' PINTURA EXTERNA PRETO SEMI BRILHO', ['Preto']],
    ['COM PINTURA EXTERNA MARROM CASTANHO R8015', ['Marrom']],
    ['MARRON SEPIA ', ['Marrom']],
    ['7 TELHAS DE 9,00 PINTURA EXTERNA CERÂMICA', ['Cerâmica']],
    ['CINZA GRAFITE - RAL 7024', ['Grafite']],
    ['DOIS LADOS BRANCOS', ['Branco']],
    ['Corte / 1 telha de 1,30 metros', []],
    ['14 unidades sem pintura', []],
    [null, []],
  ]
  for (const [texto, cores] of casos) assert.deepEqual(coresDaTinta(texto), cores, String(texto))
})
