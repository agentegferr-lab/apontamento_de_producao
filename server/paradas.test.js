import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'paradas-teste-'))
process.env.ARQUIVO_PARADAS = path.join(pasta, 'paradas.json')
const { paradas, pausasDoRegistro, resumirParadas, duracaoEntre } = await import('./paradas.js')

const registro = {
  id: 'abc',
  idOrdem: 501,
  nomeOrdem: 'OS 00501 - 001',
  operacao: 20,
  descricao: 'Colagem',
  nomeRecurso: 'Secção de Colagem',
  idFuncionario: 5,
  nomeFuncionario: 'Joao Teste',
  segmentos: [
    { tipo: 'PRODUCAO', inicio: '2026-12-02T08:00:00', fim: '2026-12-02T10:00:00' },
    { tipo: 'PARADA', nomeAtividade: 'Falta de material', local: true, inicio: '2026-12-02T10:00:00', fim: '2026-12-02T10:45:00' },
    { tipo: 'PRODUCAO', inicio: '2026-12-02T10:45:00', fim: '2026-12-02T12:00:00' },
    { tipo: 'PARADA', nomeAtividade: 'Pausa para refeição', local: true, inicio: '2026-12-02T12:00:00', fim: '2026-12-02T13:00:00' },
    { tipo: 'PARADA', nomeAtividade: 'Setup', inicio: '2026-12-02T13:00:00', fim: '2026-12-02T13:00:00' }, // zero: ignorada
  ],
}

test('duracaoEntre: milissegundos entre instantes locais, 0 se invalido ou negativo', () => {
  assert.equal(duracaoEntre('2026-12-02T10:00:00', '2026-12-02T10:45:00'), 45 * 60_000)
  assert.equal(duracaoEntre('2026-12-02T10:00:00', '2026-12-02T09:00:00'), 0)
  assert.equal(duracaoEntre('x', 'y'), 0)
})

test('pausasDoRegistro: so as pausas com duracao, com motivo, tempo e contexto', () => {
  const p = pausasDoRegistro(registro)
  assert.deepEqual(p.map((x) => [x.motivo, x.duracaoMs / 60_000, x.local]), [['Falta de material', 45, true], ['Pausa para refeição', 60, true]])
  assert.equal(p[0].id, 'abc:1')
  assert.equal(p[0].data, '2026-12-02')
  assert.equal(p[0].nomeOrdem, 'OS 00501 - 001')
  assert.equal(p[0].funcionario.nome, 'Joao Teste')
})

test('registrar guarda uma vez so (Finalizar repetido nao duplica) e persiste em disco', () => {
  assert.equal(paradas.registrar(registro), 2)
  assert.equal(paradas.registrar(registro), 0)
  assert.equal(JSON.parse(fs.readFileSync(process.env.ARQUIVO_PARADAS, 'utf8')).length, 2)
})

test('listar filtra por dia em que a pausa terminou e exige datas validas', () => {
  paradas.registrar({ ...registro, id: 'xyz', segmentos: [{ tipo: 'PARADA', nomeAtividade: 'Quebra', inicio: '2026-11-30T09:00:00', fim: '2026-11-30T09:30:00' }] })
  assert.deepEqual(paradas.listar({ inicio: '2026-12-02', fim: '2026-12-02' }).map((p) => p.motivo), ['Pausa para refeição', 'Falta de material'])
  assert.equal(paradas.listar({ inicio: '2026-11-01', fim: '2026-12-31' }).length, 3)
  assert.throws(() => paradas.listar({ inicio: '02/12/2026', fim: '2026-12-02' }), (e) => e.status === 400)
})

test('resumirParadas: total e quebra por motivo, setor e colaborador (mais tempo primeiro)', () => {
  const r = resumirParadas(paradas.listar({ inicio: '2026-11-01', fim: '2026-12-31' }))
  assert.deepEqual(r.total, { pausas: 3, tempoMs: (45 + 60 + 30) * 60_000 })
  assert.deepEqual(r.porMotivo.map((m) => [m.motivo, m.tempoMs / 60_000, m.pausas]), [['Pausa para refeição', 60, 1], ['Falta de material', 45, 1], ['Quebra', 30, 1]])
  assert.equal(r.porMotivo[0].local, true)
  assert.equal(r.porRecurso[0].recurso, 'Secção de Colagem')
  assert.equal(r.porRecurso[0].pausas, 3)
  assert.equal(r.porColaborador[0].nome, 'Joao Teste')
  assert.deepEqual(resumirParadas([]).total, { pausas: 0, tempoMs: 0 })
})

test.after(() => fs.rmSync(pasta, { recursive: true, force: true }))
