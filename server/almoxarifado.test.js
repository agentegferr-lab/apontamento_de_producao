import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'almox-teste-'))
process.env.ARQUIVO_ALMOXARIFADO = path.join(pasta, 'almoxarifado.json')
const { almoxarifado, calcularSituacao, consumoDiario, retiradaAnormal, lerQuantidade, saldosPorItem, PRAZO_REPOSICAO_DIAS, MARGEM_SEGURANCA } = await import('./almoxarifado.js')

const ana = { id: 7, nome: 'Ana Teste', matricula: '12' }
const dia = 24 * 60 * 60 * 1000
const item = (codigo) => almoxarifado.listarItens({ todos: true }).find((i) => i.codigo === codigo)

test('primeira subida carrega o catalogo inicial com os minimos combinados', () => {
  const itens = almoxarifado.listarItens()
  assert.equal(itens.length, 85)
  assert.ok(itens.every((i) => i.saldo === 0))
  // com minimo e saldo zero, o item ja aparece para repor ate a contagem inicial
  assert.ok(itens.filter((i) => i.minimo != null).every((i) => i.situacao === 'ZERADO'))
  assert.ok(itens.filter((i) => i.minimo == null).every((i) => i.situacao === 'SEM_USO'))
  assert.deepEqual(
    ['BOB-001', 'BOB-004', 'FIX-001', 'FIX-017', 'BLO-001', 'EPS-001', 'EPS-009', 'TIN-001', 'TIN-010', 'TIN-031', 'COL-001', 'COL-002', 'PIR-001'].map((c) => item(c).minimo),
    [2, 2, 500, 500, 5, 300, 300, 25, 125, null, 60, null, null],
  )
  assert.equal(item('BOB-002').nome, 'Bobina pré-pintada')
  assert.equal(item('BLO-001').vinculoEps, 'BLOCO')
  assert.ok(fs.existsSync(process.env.ARQUIVO_ALMOXARIFADO))
})

test('lerQuantidade aceita formato brasileiro e recusa zero, negativo e texto', () => {
  assert.equal(lerQuantidade('1.234,5'), 1234.5)
  assert.equal(lerQuantidade(12.5), 12.5)
  for (const ruim of ['', '0', '-3', 'abc']) assert.throws(() => lerQuantidade(ruim), (e) => e.codigo === 'QUANTIDADE_INVALIDA', ruim)
})

test('acha pelo codigo da etiqueta ou do Nomus, ignorando caixa e espacos', () => {
  assert.equal(almoxarifado.porCodigo(' fix-001 ').codigo, 'FIX-001')
  assert.equal(almoxarifado.porCodigo('0612').codigo, 'BOB-002')
  assert.throws(() => almoxarifado.porCodigo('XYZ-9'), (e) => e.codigo === 'ITEM_NAO_ENCONTRADO')
})

test('entrada, retirada e devolucao movem o saldo; retirada sem saldo e aceita e marcada', () => {
  const bob = item('BOB-001')
  const r1 = almoxarifado.movimentar({ tipo: 'ENTRADA', itemId: bob.id, quantidade: 5, fornecedor: 'Fornecedor X', nf: '123' })
  assert.equal(r1.item.saldo, 5)
  const r2 = almoxarifado.movimentar({ tipo: 'RETIRADA', itemId: bob.id, quantidade: 2, colaborador: ana, ordem: { codigo: '2764' } })
  assert.equal(r2.movimento.delta, -2)
  assert.equal(r2.item.saldo, 3)
  assert.equal(almoxarifado.movimentar({ tipo: 'DEVOLUCAO', itemId: bob.id, quantidade: 1, colaborador: ana }).item.saldo, 4)
  const semSaldo = almoxarifado.movimentar({ tipo: 'RETIRADA', itemId: bob.id, quantidade: 6, colaborador: ana })
  assert.equal(semSaldo.movimento.semSaldo, true)
  assert.equal(semSaldo.item.saldo, -2)
  assert.equal(semSaldo.item.situacao, 'ZERADO')
})

test('validacoes do movimento', () => {
  const fix = item('FIX-001')
  assert.throws(() => almoxarifado.movimentar({ tipo: 'XYZ', itemId: fix.id, quantidade: 1 }), /inválido/)
  assert.throws(() => almoxarifado.movimentar({ tipo: 'AJUSTE', itemId: fix.id, quantidade: 1 }), /inválido/) // so via contagem
  assert.throws(() => almoxarifado.movimentar({ tipo: 'PERDA', itemId: fix.id, quantidade: 1 }), /motivo/)
  assert.throws(() => almoxarifado.movimentar({ tipo: 'ENTRADA', itemId: 'nao-existe', quantidade: 1 }), (e) => e.status === 404)
})

test('desfazer grava estorno, nao apaga, e so dentro do prazo (o almoxarife pode sempre)', () => {
  const fix = item('FIX-002')
  const agora = new Date()
  const { movimento } = almoxarifado.movimentar({ tipo: 'ENTRADA', itemId: fix.id, quantidade: 1000 }, agora)
  const { estorno, item: depois } = almoxarifado.desfazer(movimento.id, {}, new Date(agora.getTime() + 60_000))
  assert.equal(estorno.delta, -1000)
  assert.equal(depois.saldo, 0)
  assert.throws(() => almoxarifado.desfazer(movimento.id), (e) => e.codigo === 'JA_DESFEITO')
  assert.throws(() => almoxarifado.desfazer(estorno.id), /estorno/)
  const velho = almoxarifado.movimentar({ tipo: 'ENTRADA', itemId: fix.id, quantidade: 10 }, new Date(agora.getTime() - 60 * 60_000)).movimento
  assert.throws(() => almoxarifado.desfazer(velho.id, {}, agora), (e) => e.codigo === 'PRAZO_DESFAZER')
  assert.equal(almoxarifado.desfazer(velho.id, { admin: true }, agora).item.saldo, 0)
  assert.equal(almoxarifado.listarMovimentos({ itemId: fix.id }).length, 4) // 2 originais + 2 estornos
})

test('retirada 5x acima da media pede confirmacao', () => {
  const fix = item('FIX-003')
  almoxarifado.movimentar({ tipo: 'ENTRADA', itemId: fix.id, quantidade: 10000 })
  for (let i = 0; i < 3; i++) almoxarifado.movimentar({ tipo: 'RETIRADA', itemId: fix.id, quantidade: 100, colaborador: ana })
  assert.throws(() => almoxarifado.movimentar({ tipo: 'RETIRADA', itemId: fix.id, quantidade: 5000, colaborador: ana }), (e) => e.codigo === 'CONSUMO_ACIMA_DO_NORMAL')
  assert.equal(almoxarifado.movimentar({ tipo: 'RETIRADA', itemId: fix.id, quantidade: 5000, colaborador: ana, confirmarExcesso: true }).item.saldo, 4700)
  assert.equal(retiradaAnormal(400, [{ tipo: 'RETIRADA', quantidade: 100, em: new Date().toISOString() }]), null) // pouco historico
})

test('contagem grava ajuste so onde difere e vira o saldo contado', () => {
  const a = item('TIN-001')
  const b = item('TIN-002')
  almoxarifado.movimentar({ tipo: 'ENTRADA', itemId: b.id, quantidade: 4 })
  const ajustes = almoxarifado.contagem([{ itemId: a.id, contado: '7' }, { itemId: b.id, contado: 4 }], { responsavel: { nome: 'Almox' } })
  assert.deepEqual(ajustes.map((x) => [x.antes, x.contado, x.diferenca]), [[0, 7, 7]])
  assert.equal(item('TIN-001').saldo, 7)
  assert.throws(() => almoxarifado.contagem([{ itemId: a.id, contado: '-1' }]), /inválida/)
  assert.throws(() => almoxarifado.contagem([]), /Nenhum/)
})

test('calcularSituacao: ponto de pedido fixo ou automatico, dias restantes e quanto comprar', () => {
  const agora = new Date('2026-12-03T12:00:00Z')
  const ret = (q, diasAtras) => ({ tipo: 'RETIRADA', quantidade: q, delta: -q, em: new Date(agora - diasAtras * dia).toISOString() })
  const ent = (q, diasAtras) => ({ tipo: 'ENTRADA', quantidade: q, delta: q, em: new Date(agora - diasAtras * dia).toISOString() })
  // 28 retiradas de 1 em 28 dias = 1 por dia; ponto automatico = ceil(1 * prazo * margem)
  const movs = [ent(40, 30), ...Array.from({ length: 28 }, (_, i) => ret(1, i))]
  const s = calcularSituacao({ minimo: null }, movs, agora)
  assert.equal(s.saldo, 12)
  assert.equal(s.consumoDiario, 1)
  assert.equal(s.pontoPedido, Math.ceil(PRAZO_REPOSICAO_DIAS * MARGEM_SEGURANCA))
  assert.equal(s.minimoOrigem, 'AUTOMATICO')
  assert.equal(s.diasRestantes, 12)
  assert.equal(s.situacao, 'OK')
  const baixo = calcularSituacao({ minimo: 20 }, movs, agora)
  assert.deepEqual([baixo.situacao, baixo.minimoOrigem, baixo.comprar], ['BAIXO', 'FIXO', 28])
  assert.equal(calcularSituacao({ minimo: null }, [], agora).situacao, 'SEM_USO')
  assert.equal(calcularSituacao({ minimo: 2 }, [], agora).situacao, 'ZERADO')
  assert.equal(calcularSituacao({ minimo: null }, [ent(5, 100)], agora).parado, true)
  // estorno nao conta como consumo
  assert.equal(consumoDiario([{ ...ret(28, 1), estornadoPor: 'x' }], agora), 0)
})

test('alertas: o que repor primeiro (zerados), retiradas sem saldo e totais', () => {
  const a = almoxarifado.alertas()
  assert.ok(a.repor.length >= 1)
  assert.equal(a.repor[0].situacao, 'ZERADO')
  assert.ok(a.retiradasSemSaldo.some((m) => m.item?.codigo === 'BOB-001'))
  assert.equal(a.totais.itens, 85)
})

test('producao de EPS baixa blocos e da entrada nas placas; cancelar estorna; nao duplica', () => {
  const bloco = item('BLO-001')
  const placa = almoxarifado.listarItens().find((i) => i.vinculoEps === 'FORRO_TR25')
  almoxarifado.movimentar({ tipo: 'ENTRADA', itemId: bloco.id, quantidade: 10 })
  const lanc = { id: 'eps1', tipo: 'FORRO_TR25', blocos: 2, metros: 160.5, comprimentoM: 2, colaborador: ana }
  assert.equal(almoxarifado.registrarProducaoEps(lanc).length, 2)
  assert.equal(almoxarifado.registrarProducaoEps(lanc).length, 0)
  assert.equal(item('BLO-001').saldo, 8)
  assert.equal(item(placa.codigo).saldo, 80.25)
  assert.equal(almoxarifado.estornarOrigem('eps:eps1').length, 2)
  assert.equal(item('BLO-001').saldo, 10)
  assert.equal(item(placa.codigo).saldo, 0)
})

test('cadastro: codigo novo por categoria, edicao sem mexer no codigo', () => {
  const novo = almoxarifado.criarItem({ nome: 'Rebite 4,8 x 16', categoria: 'Fixadores', unidade: 'un', minimo: '500', prateleira: 'A2' })
  assert.equal(novo.codigo, 'FIX-018')
  assert.equal(novo.minimo, 500)
  const editado = almoxarifado.atualizarItem(novo.id, { minimo: '', prateleira: 'A3', codigo: 'X' })
  assert.deepEqual([editado.codigo, editado.minimo, editado.prateleira], ['FIX-018', null, 'A3'])
  assert.throws(() => almoxarifado.criarItem({ nome: 'x', categoria: 'Nada', unidade: 'un' }), /categoria/)
  assert.equal(almoxarifado.atualizarItem(novo.id, { ativo: false }).ativo, false)
  assert.equal(almoxarifado.listarItens().some((i) => i.id === novo.id), false)
})

test('saldosPorItem soma os deltas por item', () => {
  assert.deepEqual([...saldosPorItem([{ itemId: 'a', delta: 2 }, { itemId: 'a', delta: -0.5 }, { itemId: 'b', delta: 1 }])], [['a', 1.5], ['b', 1]])
})

test.after(() => fs.rmSync(pasta, { recursive: true, force: true }))

test('registra quem lancou (responsavel) separado de quem recebeu o material', () => {
  const fix = item('FIX-006')
  const { movimento } = almoxarifado.movimentar({ tipo: 'RETIRADA', itemId: fix.id, quantidade: 3, colaborador: ana, registradoPor: '  Carlos Almox  ' })
  assert.equal(movimento.colaborador.nome, 'Ana Teste')
  assert.equal(movimento.registradoPor, 'Carlos Almox')
  assert.equal(almoxarifado.desfazer(movimento.id, { registradoPor: 'Carlos Almox' }).estorno.registradoPor, 'Carlos Almox')
  const [ajuste] = almoxarifado.contagem([{ itemId: fix.id, contado: 5 }], { registradoPor: 'Carlos Almox' })
  assert.ok(ajuste)
  assert.equal(almoxarifado.listarMovimentos({ itemId: fix.id })[0].registradoPor, 'Carlos Almox')
})

test('arquivo que ja existia recebe os minimos uma vez, sem sobrescrever o que o almoxarife ajustou', async () => {
  const outro = path.join(pasta, 'existente.json')
  const velho = (codigo, minimo = null) => ({ id: codigo, codigo, nome: codigo, categoria: 'Bobinas', unidade: 'bobina', minimo, ativo: true })
  fs.writeFileSync(outro, JSON.stringify({ itens: [velho('BOB-001', 7), velho('BOB-002'), velho('PIR-001')], movimentos: [] }))
  process.env.ARQUIVO_ALMOXARIFADO = outro
  const a = (await import('./almoxarifado.js?existente')).almoxarifado
  const minimo = (c) => a.listarItens({ todos: true }).find((i) => i.codigo === c).minimo
  assert.deepEqual([minimo('BOB-001'), minimo('BOB-002'), minimo('PIR-001')], [7, 2, null])
  assert.deepEqual(JSON.parse(fs.readFileSync(outro, 'utf8')).migracoes, ['tintas-kg-2026-12-08', 'minimos-2026-12-04'])
  // o almoxarife tira o minimo: na proxima subida ele NAO volta
  a.atualizarItem('BOB-002', { minimo: '' })
  const b = (await import('./almoxarifado.js?existente2')).almoxarifado
  assert.equal(b.listarItens({ todos: true }).find((i) => i.codigo === 'BOB-002').minimo, null)
})

test('zeragem de 07/12: apaga so o que e anterior ao corte, guarda copia e mantem os minimos', async () => {
  const arquivo = path.join(pasta, 'zerar.json')
  const itemVelho = { id: 'i1', codigo: 'BOB-001', nome: 'Bobina', categoria: 'Bobinas', unidade: 'bobina', minimo: 2, ativo: true }
  const mov = (id, em, delta) => ({ id, itemId: 'i1', tipo: 'ENTRADA', quantidade: delta, delta, em })
  const conteudo = JSON.stringify({ itens: [itemVelho], movimentos: [mov('m1', '2026-12-04T10:00:00.000Z', 9), mov('m2', '2026-12-07T15:00:00.000Z', 3)], migracoes: ['minimos-2026-12-04'] })
  fs.writeFileSync(arquivo, conteudo)
  process.env.ARQUIVO_ALMOXARIFADO = arquivo
  const a = (await import('./almoxarifado.js?zerar')).almoxarifado
  const [i] = a.listarItens({ todos: true })
  assert.deepEqual([i.saldo, i.minimo], [3, 2])
  assert.equal(fs.readFileSync(`${arquivo}.antes-de-zerar-2026-12-07`, 'utf8'), conteudo)
  assert.deepEqual(JSON.parse(fs.readFileSync(arquivo, 'utf8')).movimentos.map((m) => m.id), ['m2'])
})

test('tinta em caixa vira kg (x25): minimo e historico, uma vez so, com copia', async () => {
  const arquivo = path.join(pasta, 'tintas.json')
  const base = { categoria: 'Tintas', ativo: true }
  const itensVelhos = [
    { ...base, id: 't1', codigo: 'TIN-001', nome: 'Corten', unidade: 'caixa', minimo: 1, unidadeNomus: 'KG' },
    { ...base, id: 't2', codigo: 'TIN-034', nome: 'Azul', unidade: 'CAIXA', minimo: null },
    { ...base, id: 't3', codigo: 'TIN-032', nome: 'Thinner', unidade: 'lata', minimo: null },
  ]
  const mov = (id, itemId, delta) => ({ id, itemId, tipo: 'AJUSTE', quantidade: Math.abs(delta), delta, saldoApos: delta, saldoAntes: 0, em: '2026-12-07T18:00:00.000Z' })
  const conteudo = JSON.stringify({ itens: itensVelhos, movimentos: [mov('m1', 't1', 2), mov('m2', 't3', 4)], migracoes: ['minimos-2026-12-04'] })
  fs.writeFileSync(arquivo, conteudo)
  process.env.ARQUIVO_ALMOXARIFADO = arquivo
  for (const volta of ['kg1', 'kg2']) {
    const a = (await import(`./almoxarifado.js?${volta}`)).almoxarifado
    const por = Object.fromEntries(a.listarItens({ todos: true }).map((i) => [i.codigo, [i.saldo, i.unidade, i.minimo]]))
    assert.deepEqual(por, { 'TIN-001': [50, 'kg', 25], 'TIN-034': [0, 'kg', null], 'TIN-032': [4, 'lata', null] }, volta)
  }
  assert.equal(fs.readFileSync(`${arquivo}.antes-tintas-kg`, 'utf8'), conteudo)
})
