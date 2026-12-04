import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rnc-teste-'))
process.env.ARQUIVO_RNC = path.join(pasta, 'rnc.json')
process.env.PASTA_RNC_FOTOS = path.join(pasta, 'fotos')

const { rnc, somarDiasUteis, numero, prazoDe, MAX_FOTOS, ISHIKAWA } = await import('./rnc.js')

const ana = { id: 7, nome: 'Ana Teste', matricula: '12' }
const base = { colaborador: ana, setorDeteccao: 'Colagem', setorOrigem: 'Pintura', tipoProblema: 'Pintura / cor', quantidade: '12,5', unidade: 'm²', descricao: 'cor diferente do pedido', produto: 'Telha TR25' }
// quinta-feira 03/12/2026 10:00
const quinta = new Date(2026, 11, 3, 10, 0, 0)
const disposicao = { disposicoes: { RETRABALHO: { marcado: true, quantidade: '12,5', responsavel: 'Bia', data: '2026-12-03' } } }
// Tudo que a Qualidade preenche, alem da disposicao (sem a secao de acao corretiva).
const identificacao = {
  referencia: 'OS 1',
  clienteFornecedor: 'Não se aplica',
  gravidade: 'BAIXA',
  reincidencia: { sim: false },
  requisito: 'Cor do pedido',
  outrosVerificados: 'SIM',
  custo: '0',
  custoLimite: '500',
  assinaturas: { qualidade: { nome: 'Q', data: '2026-12-20' }, responsavelAcoes: { nome: 'Bia', data: '2026-12-20' } },
}
const analise = {
  equipe: 'Bia e Q',
  porques: ['a', 'b', 'c', 'd', 'e'],
  ishikawa: { [ISHIKAWA[0].id]: { marcado: true, descricao: 'sem instrução' } },
  documentosAtualizar: 'IT de pintura',
}
const verificacaoCompleta = { dataPrevista: '2027-01-10', data: '2027-01-12', novaOcorrencia: false, como: 'Inspeção de 5 lotes', resultado: 'EFICAZ' }

test('numero aceita formato brasileiro e recusa negativo', () => {
  assert.equal(numero('1.234,5'), 1234.5)
  assert.equal(numero('12.5'), 12.5)
  assert.equal(numero(''), null)
  assert.equal(numero('-1'), null)
})

test('dias uteis pulam sabado e domingo', () => {
  assert.equal(somarDiasUteis(quinta, 2).getDate(), 7) // quinta + 2 uteis = segunda 07
  assert.equal(somarDiasUteis(quinta, 10).getDate(), 17)
})

test('abertura: valida o minimo do operador', () => {
  for (const falta of [{ setorDeteccao: 'X' }, { setorOrigem: '' }, { tipoProblema: '' }, { quantidade: 0 }, { unidade: 'x' }, { descricao: '  ' }, { produto: '' }]) {
    assert.throws(() => rnc.abrir({ ...base, ...falta }), (e) => e.status === 400, JSON.stringify(falta))
  }
})

test('numeracao sequencial por ano, no formato RNC-001/2026', () => {
  const a = rnc.abrir(base, quinta)
  const b = rnc.abrir({ ...base, setorOrigem: 'Corte' }, quinta)
  const c = rnc.abrir({ ...base, setorOrigem: 'Colagem' }, new Date(2027, 0, 4))
  assert.deepEqual([a.numero, b.numero, c.numero], ['RNC-001/2026', 'RNC-002/2026', 'RNC-001/2027'])
  assert.equal(a.status, 'ABERTA')
  assert.equal(a.quantidade, 12.5)
  assert.equal(a.encontrado, 'Pintura / cor. cor diferente do pedido')
  assert.equal(a.origem, 'PRODUCAO')
})

test('pedido preenche produto (item escolhido), referencia e cliente com cidade', () => {
  const item = { item: '00010', descricao: 'TELHA FORRO TR40', medidas: '6 X 3,50' }
  const pedido = { codigo: 'PD 02138', cliente: 'Cliente X', cidade: 'Sorocaba - SP', itens: [item], item }
  const r = rnc.abrir({ ...base, produto: '', setorOrigem: 'EPS', pedido }, quinta)
  assert.equal(r.produto, 'TELHA FORRO TR40 · 6 X 3,50')
  assert.equal(r.referencia, 'PD 02138 · item 00010')
  assert.equal(r.clienteFornecedor, 'Cliente X · Sorocaba - SP')
  assert.deepEqual(r.pedido, { codigo: 'PD 02138', cliente: 'Cliente X', cidade: 'Sorocaba - SP', item })
  // pedido com varios itens e nenhum escolhido: pede pra escolher
  assert.throws(() => rnc.abrir({ ...base, produto: '', setorOrigem: 'EPS', pedido: { ...pedido, item: null } }, quinta), /Escolha o produto/)
})

test('fluxo completo: disposicao, decisao, analise, acoes, verificacao, encerramento', () => {
  const r = rnc.abrir({ ...base, setorOrigem: 'Logística' }, quinta)
  assert.equal(prazoDe(r, quinta).prazo, new Date(2026, 11, 4, 10).toISOString()) // 24 h
  assert.equal(prazoDe(r, new Date(2026, 11, 5)).atrasada, true)
  assert.throws(() => rnc.encerrar(r.id, { nome: 'Q' }), /ainda não pode/)

  assert.equal(rnc.atualizar(r.id, disposicao).status, 'DECISAO')
  assert.equal(rnc.atualizar(r.id, { gravidade: 'MEDIA', decisao: { tipo: 'ACAO', responsavel: 'Q', data: '2026-12-04' } }).status, 'ANALISE')
  const acao = { oque: 'Conferir cor antes de pintar', porque: 'evitar erro', quem: 'Bia', onde: 'Pintura', quando: '2026-12-10', como: 'checklist', custo: '0' }
  assert.equal(rnc.atualizar(r.id, { causaRaiz: 'Sem conferência da cor no pedido', acoes: [acao] }).status, 'ACAO')
  const feita = rnc.atualizar(r.id, { acoes: [{ ...acao, ok: true }] }, new Date(2026, 11, 10))
  assert.equal(feita.status, 'VERIFICACAO')
  assert.equal(feita.prazo, new Date(new Date(2026, 11, 10).getTime() + 90 * 86400000).toISOString())
  assert.equal(rnc.atualizar(r.id, { verificacao: { resultado: 'NAO_EFICAZ' } }).status, 'ANALISE')
  assert.equal(rnc.atualizar(r.id, { verificacao: { resultado: 'EFICAZ' } }).status, 'ENCERRAMENTO')
  assert.throws(() => rnc.encerrar(r.id, { nome: '' }), /aprova/)
  assert.throws(() => rnc.encerrar(r.id, { nome: 'Gerente' }), (e) => e.codigo === 'CAMPOS_OBRIGATORIOS')
  const pronta = rnc.atualizar(r.id, { ...identificacao, gravidade: 'MEDIA', ...analise, verificacao: verificacaoCompleta })
  assert.deepEqual(pronta.pendencias, [])
  assert.deepEqual(pronta.fotos, []) // foto nao e obrigatoria
  const fim = rnc.encerrar(r.id, { nome: 'Gerente' })
  assert.equal(fim.status, 'ENCERRADA')
  assert.equal(fim.assinaturas.aprovacao.nome, 'Gerente')
  assert.throws(() => rnc.atualizar(r.id, { custo: 1 }), (e) => e.codigo === 'RNC_FECHADA')
})

test('secao 04: qualquer criterio exige acao corretiva', () => {
  const casos = [
    { gravidade: 'ALTA' },
    { origem: 'RECLAMACAO_CLIENTE' },
    { origem: 'AUDITORIA' },
    { custo: '600', custoLimite: '500' },
    { reincidencia: { sim: true } },
  ]
  casos.forEach((caso, i) => {
    const r = rnc.abrir({ ...base, setorOrigem: 'Comercial', tipoProblema: ['Medida errada', 'Amassado ou risco', 'Colagem soltando', 'Material com defeito', 'Falta de material'][i] }, quinta)
    assert.throws(
      () => rnc.atualizar(r.id, { ...disposicao, ...caso, decisao: { tipo: 'CORRECAO' } }),
      (e) => e.codigo === 'CRITERIO_EXIGE_ACAO',
      JSON.stringify(caso),
    )
    assert.equal(rnc.obter(r.id).status, 'ABERTA') // nada foi gravado na recusa
  })
})

test('sem criterio, "apenas correcao" vai direto pro encerramento', () => {
  const r = rnc.abrir({ ...base, setorOrigem: 'Recebimento' }, quinta)
  const u = rnc.atualizar(r.id, { ...disposicao, ...identificacao, decisao: { tipo: 'CORRECAO', responsavel: 'Q', data: '2026-12-04' } })
  assert.equal(u.status, 'ENCERRAMENTO')
  assert.deepEqual(u.pendencias, []) // sem acao corretiva, secoes 05 a 07 nao sao cobradas
  assert.equal(rnc.encerrar(r.id, { nome: 'Q' }).status, 'ENCERRADA')
})

test('reincidencia automatica: mesmo setor e problema em 90 dias', () => {
  const a = rnc.abrir({ ...base, setorOrigem: 'Corte/Forro' }, new Date(2026, 5, 1))
  const b = rnc.abrir({ ...base, setorOrigem: 'Corte/Forro' }, new Date(2026, 6, 1))
  const c = rnc.abrir({ ...base, setorOrigem: 'Corte/Forro' }, new Date(2026, 11, 1)) // mais de 90 dias depois
  assert.deepEqual(b.criterios.anteriores, [a.numero])
  assert.equal(b.criterios.reincidencia, true)
  assert.equal(c.criterios.reincidencia, false)
  rnc.cancelar(a.id, { motivo: 'aberta por engano' })
  assert.equal(rnc.obter(b.id).criterios.reincidencia, false) // cancelada nao conta
})

test('pendencias apontam o campo que falta, inclusive o "qual?" das opcoes marcadas', () => {
  const r = rnc.abrir({ ...base, setorOrigem: 'Expedição' }, quinta)
  const u = rnc.atualizar(r.id, { ...disposicao, ...identificacao, origem: 'OUTRA', reincidencia: { sim: true }, decisao: { tipo: 'ACAO' } })
  for (const esperado of ['01 · Qual origem', '01 · RNC anterior nº', '04 · Responsável pela decisão', '05 · Causa raiz', '06 · Ao menos uma ação', '07 · Resultado']) {
    assert.ok(u.pendencias.includes(esperado), esperado)
  }
  assert.equal(u.pendencias.some((p) => /foto/i.test(p)), false)
})

test('fotos: so JPG/PNG, com limite, e nome vindo da URL nao vira caminho', () => {
  const r = rnc.abrir({ ...base, setorOrigem: 'Administrativo' }, quinta)
  assert.throws(() => rnc.salvarFoto(r.id, Buffer.from('<html>')), (e) => e.codigo === 'FOTO_INVALIDA')
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0x00])
  const com = rnc.salvarFoto(r.id, jpg)
  assert.equal(com.evidencias.foto, true)
  assert.ok(fs.existsSync(rnc.caminhoDaFoto(r.id, com.fotos[0])))
  assert.throws(() => rnc.caminhoDaFoto(r.id, '../../rnc.json'), (e) => e.status === 404)
  for (let i = 1; i < MAX_FOTOS; i++) rnc.salvarFoto(r.id, jpg)
  assert.throws(() => rnc.salvarFoto(r.id, jpg), (e) => e.codigo === 'LIMITE_FOTOS')
})

test('fica em disco', () => {
  const gravado = JSON.parse(fs.readFileSync(process.env.ARQUIVO_RNC, 'utf8'))
  assert.equal(gravado.length, rnc.listar().length)
})

test.after(() => fs.rmSync(pasta, { recursive: true, force: true }))
