import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { nomus } from './nomus.js'
import { normalizarPedido } from './pedidosOcultos.js'

/**
 * Material de cada pedido (telha sanduiche, telha simples, parafuso...) pra coluna "Material"
 * da tela de Entregas. Vem dos ITENS do pedido no Nomus (`/pedidos` -> itensPedido[].idProduto
 * -> `/produtos/{id}`.descricao), nao das ordens de producao: parafuso e outros itens
 * revendidos nao tem OS, mas estao no pedido.
 *
 * Resolvido em segundo plano e guardado em disco (dados/cache-materiais-pedido.json): os
 * itens de um pedido ja lancado praticamente nao mudam, entao cada pedido custa umas poucas
 * chamadas ao Nomus UMA vez so. A tela mostra "—" ate resolver e se atualiza sozinha.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ARQUIVO = process.env.ARQUIVO_MATERIAIS_PEDIDO
  ? path.resolve(process.env.ARQUIVO_MATERIAIS_PEDIDO)
  : path.join(__dirname, '..', 'dados', 'cache-materiais-pedido.json')

const semAcento = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()

// A PRIMEIRA regra que casar vence — das mais especificas pras mais gerais. Texto ja sem acento.
const REGRAS = [
  // Parafuso PRIMEIRO: a descricao de parafuso de costura cita "(TELHA/TELHA)" e cairia em Telha.
  [/PARAFUSO/, 'Parafuso'],
  [/TELHA\s+SEMI\s*-?\s*SAND/, 'Telha semi sanduíche'],
  [/TELHA\s+SAND|SANDUICHE/, 'Telha sanduíche'],
  [/TELHA\s+FORRO|FORRO\s+METALICO/, 'Telha forro'],
  [/TELHA\s+SIMPLES/, 'Telha simples'],
  [/TELHA\s+ONDULADA/, 'Telha ondulada'],
  [/TELHA\s+TRANSLUCIDA/, 'Telha translúcida'],
  [/TELHA/, 'Telha'],
  [/CUMIEIRA|CUMEEIRA/, 'Cumeeira'],
  [/CALHA|RUFO|PINGADEIRA|BOCAL|ACABAMENTO/, 'Calha / rufo'],
  [/FORRO\s+(PVC|CHAPA)|^FORRO/, 'Forro'],
  [/METALON/, 'Metalon'],
  [/VIGA\s+U/, 'Viga U'],
  [/TELA\s+SOLD/, 'Tela soldada'],
  [/VERGALHAO/, 'Vergalhão'],
  [/TRELICA/, 'Treliça'],
  [/TINTA/, 'Tinta'],
  [/\bEPS\b/, 'EPS'],
  [/PORTA/, 'Porta'],
  [/BOBINA/, 'Bobina'],
  [/FRETE|MAO\s+DE\s+OBRA|SERVICO/, 'Serviço'],
]

/** Descricao de produto do Nomus -> categoria curta pra exibir ("Outros" quando nao reconhece). */
export function categorizarMaterial(descricao) {
  const t = semAcento(descricao)
  for (const [regra, categoria] of REGRAS) if (regra.test(t)) return categoria
  return 'Outros'
}

/** Quantidade do Nomus em texto BR ("1.204,7") -> numero. */
function quantidadeBr(texto) {
  const n = Number(String(texto ?? '').trim().replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

/**
 * Itens do pedido -> { categorias (sem repetir, na ordem do pedido), itens }. Cada entrada e a
 * descricao do produto ou { descricao, quantidade (texto BR do Nomus), unidade (sigla) }.
 */
export function resumirMateriais(entradas) {
  const itens = (entradas ?? [])
    .map((e) => (e != null && typeof e === 'object' ? e : { descricao: e }))
    .filter((e) => e.descricao != null && String(e.descricao).trim() !== '')
    .map((e) => {
      const descricao = String(e.descricao).trim()
      const item = { descricao, categoria: categorizarMaterial(descricao) }
      if ('quantidade' in e) Object.assign(item, { quantidade: quantidadeBr(e.quantidade), unidade: e.unidade ?? null })
      return item
    })
  return { categorias: [...new Set(itens.map((i) => i.categoria))], itens }
}

/** Entrada antiga do cache, de quando se guardava so a descricao: falta a quantidade dos itens. */
export function semQuantidades(entrada) {
  return Boolean(entrada?.itens?.some((i) => !('quantidade' in i)))
}

/**
 * m² do pedido por categoria de material (so itens vendidos em M2) — base da metragem entregue
 * por tipo na tela de Entregas. O TRANSPASSE (sobreposicao da telha, vem como item separado)
 * conta junto da telha de maior metragem do pedido. null = quantidades ainda nao buscadas.
 */
export function areasPorCategoria(itens) {
  if (semQuantidades({ itens })) return null
  const areas = {}
  let transpasse = 0
  for (const i of itens ?? []) {
    if (semAcento(i.unidade).trim() !== 'M2' || !(i.quantidade > 0)) continue
    if (/TRANSPASSE/.test(semAcento(i.descricao))) transpasse += i.quantidade
    else areas[i.categoria] = (areas[i.categoria] ?? 0) + i.quantidade
  }
  if (transpasse > 0) {
    const telha = Object.keys(areas)
      .filter((c) => c.startsWith('Telha'))
      .sort((a, b) => areas[b] - areas[a])[0]
    const destino = telha ?? 'Transpasse'
    areas[destino] = (areas[destino] ?? 0) + transpasse
  }
  return areas
}

/** "2019" / "PD 02019" / "pd02019" -> chave "2019" (mesma normalizacao dos pedidos ocultos). */
export const chaveDoPedido = normalizarPedido

const cache = new Map() // chave -> { categorias, itens, em }
try {
  for (const [chave, v] of Object.entries(JSON.parse(fs.readFileSync(ARQUIVO, 'utf8')))) cache.set(chave, v)
  console.log(`[materiais] ${cache.size} pedido(s) com material resolvido(s) restaurado(s) do disco`)
} catch (erro) {
  if (erro.code !== 'ENOENT') console.warn('[materiais] cache em disco ilegivel, comecando vazio:', erro.message)
}

let gravacaoAgendada = false
function persistir() {
  if (gravacaoAgendada) return
  gravacaoAgendada = true
  const timer = setTimeout(() => {
    gravacaoAgendada = false
    try {
      fs.mkdirSync(path.dirname(ARQUIVO), { recursive: true })
      const temporario = `${ARQUIVO}.tmp`
      fs.writeFileSync(temporario, JSON.stringify(Object.fromEntries(cache)), 'utf8')
      fs.renameSync(temporario, ARQUIVO)
    } catch (erro) {
      console.warn('[materiais] falha ao gravar cache em disco:', erro.message)
    }
  }, 1000)
  timer.unref?.()
}

const NAO_ENCONTRADO_VALE_MS = 24 * 60 * 60 * 1000

/**
 * Uma entrada em cache vale enquanto nao expirar: material resolvido vale pra sempre (os itens
 * de um pedido ja entregue nao mudam); "pedido nao encontrado" vale 24h e depois e tentado de
 * novo (o numero pode ter sido digitado errado, ou o pedido criado depois).
 */
export function entradaValida(entrada, agora = Date.now()) {
  if (!entrada) return false
  if (entrada.naoEncontrado) return agora - entrada.em < NAO_ENCONTRADO_VALE_MS
  return true
}

/**
 * Material ja resolvido do pedido, ou null (ainda nao resolvido). `categorias: []` com
 * `naoEncontrado: true` = o Nomus nao tem esse numero de pedido (a tela para de esperar).
 */
export function materiaisConhecidos(pedido) {
  const chave = chaveDoPedido(pedido)
  const entrada = chave ? cache.get(chave) : null
  return entradaValida(entrada) ? entrada : null
}

const COOLDOWN_FALHA_MS = 5 * 60 * 1000
const PAUSA_ENTRE_PEDIDOS_MS = 400
const proximaTentativa = new Map() // chave -> quando pode tentar de novo
const fila = new Set()
let rodando = null

const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

async function resolverPedido(chave) {
  const codigo = `PD ${chave.padStart(5, '0')}`
  const encontrados = await nomus.consultaSemCache('/pedidos', { query: `codigoPedido=="${codigo}"`, pagina: 1 })
  const pedido = encontrados[0]
  if (!pedido) {
    cache.set(chave, { categorias: [], itens: [], naoEncontrado: true, em: Date.now() })
    persistir()
    return
  }
  const itens = []
  for (const item of pedido.itensPedido ?? []) {
    if (item?.idProduto == null) continue
    const produto = await nomus.produtoPorId(item.idProduto)
    itens.push({
      descricao: produto?.descricao ?? produto?.nome ?? null,
      quantidade: item.quantidade ?? null,
      unidade: produto?.siglaUnidadeMedida ?? null,
    })
  }
  cache.set(chave, { ...resumirMateriais(itens), em: Date.now() })
  persistir()
}

async function processarFila() {
  while (fila.size > 0) {
    const chave = fila.values().next().value
    fila.delete(chave)
    try {
      await resolverPedido(chave)
    } catch (erro) {
      proximaTentativa.set(chave, Date.now() + COOLDOWN_FALHA_MS)
      console.warn(`[materiais] pedido ${chave}: ${erro.message}`)
    }
    await dormir(PAUSA_ENTRE_PEDIDOS_MS)
  }
}

/** Enfileira, em segundo plano, os pedidos que ainda nao tem material resolvido. Nunca espera. */
export function pedirMateriais(pedidos) {
  for (const pedido of pedidos ?? []) {
    const chave = chaveDoPedido(pedido)
    const entrada = cache.get(chave)
    // Entrada sem quantidades continua valendo na tela, mas e rebuscada pra completar.
    if (!chave || (entradaValida(entrada) && !semQuantidades(entrada)) || fila.has(chave)) continue
    if ((proximaTentativa.get(chave) ?? 0) > Date.now()) continue
    fila.add(chave)
  }
  if (fila.size > 0 && !rodando) {
    rodando = processarFila()
      .catch((erro) => console.warn('[materiais] fila falhou:', erro.message))
      .finally(() => {
        rodando = null
      })
  }
}
