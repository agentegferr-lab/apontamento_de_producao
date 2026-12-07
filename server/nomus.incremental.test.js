import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

// Tem que vir ANTES de importar nomus.js: o cache em disco e a config sao lidos no import.
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'nomus-inc-'))
process.env.ARQUIVO_CACHE_NOMUS = path.join(pasta, 'cache.json')
// Ids sequenciais de teste nao podem colidir com os cancelamentos reais do computador.
process.env.ARQUIVO_CANCELAMENTOS = path.join(pasta, 'cancelamentos.json')
process.env.ARQUIVO_CANCELAMENTOS_FIXOS = path.join(pasta, 'fixos.json')
process.env.NOMUS_API_KEY = 'chave-de-teste'
process.env.NOMUS_BASE_URL = 'http://nomus.falso/rest'
process.env.CACHE_TTL_MS = '1'

const { nomus, forcarAtualizacao } = await import('./nomus.js')

// Nomus de mentira: /apontamentos devolve do id mais NOVO pro mais antigo, 50 por pagina.
let ids = Array.from({ length: 120 }, (_, i) => 120 - i)
let paginasPedidas = []
let falhasDeRedeRestantes = 0
const realFetch = globalThis.fetch
let unidadeDoNomus // o Nomus preenche a unidade sozinho; o POST nao leva
globalThis.fetch = async (url, opcoes) => {
  const u = new URL(url)
  if (opcoes?.method === 'POST') return new Response(JSON.stringify({ id: 201 }), { status: 201, headers: { 'Content-Type': 'application/json' } })
  const pagina = Number(u.searchParams.get('pagina') ?? 1)
  if (falhasDeRedeRestantes > 0) {
    falhasDeRedeRestantes--
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
  }
  paginasPedidas.push(pagina)
  const fatia = ids.slice((pagina - 1) * 50, pagina * 50).map((id) => (id === 201 ? { id, quantidade: 50, unidadeMedida: unidadeDoNomus } : { id }))
  return new Response(JSON.stringify(fatia), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

const esperarAte = async (condicao, ms = 3000) => {
  const limite = Date.now() + ms
  while (Date.now() < limite) {
    if (condicao()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('timeout esperando a atualizacao de fundo')
}

test('primeira leitura faz a varredura completa (3 paginas para 120 registros)', async () => {
  const lista = await nomus.apontamentos()
  assert.equal(lista.length, 120)
  assert.deepEqual(paginasPedidas, [1, 2, 3])
})

test('atualizacao seguinte so busca as paginas novas e junta com o que ja tinha', async () => {
  ids = [123, 122, 121, ...ids] // 3 apontamentos novos no topo
  paginasPedidas = []
  await new Promise((r) => setTimeout(r, 5)) // deixa o TTL de 1ms vencer
  const antiga = await nomus.apontamentos() // devolve o velho na hora e atualiza em fundo
  assert.equal(antiga.length, 120)
  await esperarAte(() => paginasPedidas.length >= 2)
  await new Promise((r) => setTimeout(r, 50))
  assert.ok(paginasPedidas.length <= 2, `esperava <= 2 paginas, buscou ${paginasPedidas.length}`)
  await new Promise((r) => setTimeout(r, 5))
  const nova = await nomus.apontamentos()
  assert.equal(nova.length, 123)
  assert.deepEqual(nova.slice(0, 3).map((x) => x.id), [123, 122, 121])
  assert.equal(new Set(nova.map((x) => x.id)).size, 123, 'sem duplicados')
})

test('forcarAtualizacao tambem e incremental (nao refaz as paginas todas)', async () => {
  ids = [124, ...ids]
  paginasPedidas = []
  forcarAtualizacao(['apontamentos'])
  await nomus.apontamentos()
  await esperarAte(() => paginasPedidas.length >= 2)
  await new Promise((r) => setTimeout(r, 50))
  assert.ok(paginasPedidas.length <= 2)
})

test('queda de conexao no meio da varredura e tentada de novo em vez de derrubar tudo', async () => {
  ids = [200, ...ids]
  paginasPedidas = []
  falhasDeRedeRestantes = 1
  forcarAtualizacao(['apontamentos'])
  await nomus.apontamentos()
  await esperarAte(() => paginasPedidas.length >= 2, 6000)
  await new Promise((r) => setTimeout(r, 50))
  const lista = await nomus.apontamentos()
  assert.equal(lista[0].id, 200)
})

test('apontamento gravado pelo app e trocado pela versao do Nomus (com a unidade), sem duplicar', async () => {
  await nomus.criarApontamento({ quantidade: 50, unidadeMedida: '' })
  ids = [201, ...ids]
  unidadeDoNomus = 'METRO QUADRADO'
  paginasPedidas = []
  await nomus.apontamentos() // devolve o provisorio na hora e atualiza em fundo
  await esperarAte(() => paginasPedidas.length >= 2)
  await new Promise((r) => setTimeout(r, 50))
  const lista = await nomus.apontamentos()
  const meus = lista.filter((a) => a.id === 201)
  assert.equal(meus.length, 1)
  assert.equal(meus[0].unidadeMedida, 'METRO QUADRADO')
})

test('registro antigo preso no cache sem unidade (null) tambem e trocado', async () => {
  // Como ficou no servidor: sem a marca de provisorio e com unidadeMedida null.
  const preso = (await nomus.apontamentos()).find((a) => a.id === 201)
  await new Promise((r) => setTimeout(r, 100)) // termina a atualizacao que a leitura acima disparou
  preso.unidadeMedida = null
  let depois = []
  for (let i = 0; i < 20 && !depois[0]?.unidadeMedida; i++) {
    forcarAtualizacao(['apontamentos'])
    await nomus.apontamentos()
    await new Promise((r) => setTimeout(r, 100))
    depois = (await nomus.apontamentos()).filter((a) => a.id === 201)
  }
  assert.equal(depois.length, 1)
  assert.equal(depois[0].unidadeMedida, 'METRO QUADRADO')
})

test.after(() => {
  globalThis.fetch = realFetch
  fs.rmSync(pasta, { recursive: true, force: true })
})
