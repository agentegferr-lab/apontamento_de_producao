import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from './config.js'
import { cancelamentos } from './cancelamentos.js'

export class NomusError extends Error {
  constructor(mensagem, { status, corpo, retryAfterMs } = {}) {
    super(mensagem)
    this.name = 'NomusError'
    this.status = status ?? 502
    this.corpo = corpo
    this.retryAfterMs = retryAfterMs
  }
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * O Nomus responde 429 com um campo `tempoAteLiberar`, mas a documentacao nao diz a
 * unidade. Numeros pequenos so fazem sentido como segundos (2 = 2s, nao 2ms), numeros
 * grandes so fazem sentido como milissegundos. O corte em 300 separa os dois casos:
 * uma espera legitima em segundos nao passa de alguns minutos.
 */
function normalizarEspera(valor) {
  const n = Number(valor)
  if (!Number.isFinite(n) || n <= 0) return null
  return n <= 300 ? n * 1000 : n
}

function extrairRetryAfter(corpo, headers) {
  const doCorpo = normalizarEspera(corpo?.tempoAteLiberar)
  if (doCorpo) return doCorpo

  const header = headers?.get?.('retry-after')
  if (header) {
    const segundos = Number(header)
    if (Number.isFinite(segundos)) return segundos * 1000
    const data = Date.parse(header)
    if (Number.isFinite(data)) return Math.max(0, data - Date.now())
  }
  return null
}

async function lerCorpo(resposta) {
  const texto = await resposta.text()
  if (!texto) return null
  try {
    return JSON.parse(texto)
  } catch {
    return texto
  }
}

/**
 * Extrai uma mensagem legivel do corpo de erro do Nomus pra logar/mostrar ao operador.
 * O formato do corpo varia por endpoint (string solta, {mensagem}, {message}, lista de
 * erros de validacao) — sem isso, um corpo em formato inesperado virava um erro generico
 * tipo "Nomus retornou 406 em POST /apontamentos" sem dizer POR QUE, dificultando o
 * diagnostico (foi o caso do 406 com quantidade produzida, 2026-07-16).
 */
function extrairDetalheErro(corpo) {
  if (!corpo) return ''
  if (typeof corpo === 'string') return `: ${corpo}`
  if (Array.isArray(corpo)) return corpo.length ? `: ${JSON.stringify(corpo)}` : ''
  const texto = corpo.mensagem || corpo.message || corpo.erro || corpo.error
  if (texto) return `: ${texto}`
  try {
    const bruto = JSON.stringify(corpo)
    return bruto && bruto !== '{}' ? `: ${bruto}` : ''
  } catch {
    return ''
  }
}

function montarUrl(caminho, query) {
  const url = new URL(config.baseUrl + caminho)
  for (const [chave, valor] of Object.entries(query ?? {})) {
    if (valor !== undefined && valor !== null && valor !== '') {
      url.searchParams.set(chave, String(valor))
    }
  }
  return url
}

/**
 * Uma requisicao ao Nomus, com retry apenas para 429 (throttling).
 * Nao ha retry para 5xx: um POST /apontamentos que falhou por erro do servidor pode ter
 * sido gravado, e reenviar duplicaria o apontamento. Quem decide retentar e o operador.
 */
const TENTATIVAS_FALHA_DE_REDE = 3

async function requisitar(metodo, caminho, { query, body, maxTentativas, maxEsperaMs } = {}) {
  const url = montarUrl(caminho, query)
  const tentativasPermitidas = maxTentativas ?? config.maxTentativasThrottle
  const esperaMaximaMs = maxEsperaMs ?? config.maxEsperaThrottleMs

  for (let tentativa = 1; ; tentativa++) {
    let resposta
    try {
      resposta = await fetch(url, {
        method: metodo,
        headers: {
          Authorization: `Basic ${config.credencialBasic}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(config.timeoutMs),
      })
    } catch (erro) {
      const timeout = erro.name === 'TimeoutError' || erro.name === 'AbortError'
      // Queda de conexao no meio de uma varredura de dezenas de paginas (ECONNRESET): GET e
      // idempotente, entao tenta de novo em vez de jogar fora todas as paginas ja lidas.
      if (metodo === 'GET' && !timeout && tentativa <= TENTATIVAS_FALHA_DE_REDE) {
        console.warn(`[nomus] falha de rede em GET ${caminho} (${erro.message}) - tentando de novo (${tentativa}/${TENTATIVAS_FALHA_DE_REDE})`)
        await dormir(1000 * tentativa)
        continue
      }
      throw new NomusError(
        timeout
          ? `Nomus nao respondeu em ${config.timeoutMs}ms (${metodo} ${caminho})`
          : `Falha de rede ao chamar o Nomus (${metodo} ${caminho}): ${erro.message}`,
        { status: timeout ? 504 : 502 },
      )
    }

    const corpo = await lerCorpo(resposta)

    if (resposta.status === 429) {
      const esperaMs = extrairRetryAfter(corpo, resposta.headers) ?? 2000
      const podeRetentar = tentativa <= tentativasPermitidas && esperaMs <= esperaMaximaMs

      if (!podeRetentar) {
        throw new NomusError('Nomus esta limitando as requisicoes (429). Tente novamente.', {
          status: 429,
          corpo,
          retryAfterMs: esperaMs,
        })
      }
      console.warn(
        `[nomus] 429 em ${metodo} ${caminho} - aguardando ${esperaMs}ms (tentativa ${tentativa}/${tentativasPermitidas})`,
      )
      await dormir(esperaMs)
      continue
    }

    if (resposta.status === 401 || resposta.status === 403) {
      throw new NomusError('Chave de integracao do Nomus rejeitada (verifique NOMUS_API_KEY).', {
        status: 502, // nao repassa 401 pro browser: o problema e do servidor, nao do operador
        corpo,
      })
    }

    if (resposta.status === 404) {
      throw new NomusError(`Nomus retornou 404 em ${metodo} ${caminho}`, { status: 404, corpo })
    }

    if (!resposta.ok) {
      throw new NomusError(
        `Nomus retornou ${resposta.status} em ${metodo} ${caminho}${extrairDetalheErro(corpo)}`,
        { status: resposta.status, corpo },
      )
    }

    return corpo
  }
}

const comoLista = (v) => (Array.isArray(v) ? v : v?.content ?? v?.lista ?? v?.dados ?? [])

/**
 * CONFIRMADO contra o Nomus real (2026-07-15, comparando com um projeto irmao que ja
 * integra com o mesmo Nomus/mesma empresa havia dias): endpoints de lista paginam em
 * SILENCIO, sempre 50 registros por pagina, via `?pagina=N` comecando em 1 — sem
 * metadados de pagina na resposta e sem avisar que ha mais paginas. Um GET sem esse
 * parametro so devolve a pagina 1. Isto e o que fazia o resolver nao achar ordens/
 * operacoes que nao estivessem entre os ~50 registros mais recentes.
 *
 * So termina quando uma pagina vem MAIS CURTA que o tamanho de pagina — a mesma
 * heuristica usada no projeto irmao. Uma pausa de 300ms entre paginas evita martelar
 * o Nomus (que ja throttlou em 429 durante o desenvolvimento).
 *
 * INCIDENTE (2026-07-27): o cache de "operacoes:todas" (2000+ registros, ~40 paginas)
 * ficou 3 DIAS parado sem ninguem perceber — cada tentativa de atualizacao em fundo
 * (comCache, a cada ~60s) reiniciava a varredura do zero, e sob o throttle que o Nomus
 * estava aplicando nessa janela (esperas de 30-45s por pagina), o limite padrao de
 * espera (config.maxEsperaThrottleMs, 30s) fazia `requisitar` desistir ANTES do tempo
 * que o proprio Nomus pediu pra esperar — a varredura inteira (dezenas de paginas ja
 * buscadas) era descartada, e a proxima tentativa comecava do zero de novo. Resultado:
 * pedido/OS criada nos ultimos 3 dias nao resolvia ("Processo nao encontrado no Nomus")
 * mesmo existindo de verdade, porque o cache nunca chegava a terminar uma volta inteira.
 *
 * Isto aqui e SEMPRE uma atualizacao de fundo (stale-while-revalidate — quem pediu ja
 * recebeu o valor antigo na hora, ver comCache) — nunca bloqueia um operador esperando
 * na tela. Por isso vale a pena esperar bem mais o throttle passar (e tentar mais vezes)
 * em vez de desistir cedo e jogar fora o progresso: maxEsperaMs bem maior que o padrao
 * das chamadas interativas (iniciar/pausar/finalizar), que continuam com o limite curto
 * pra falhar rapido e dar um erro claro pro operador em vez de travar a tela.
 */
async function requisitarPaginado(caminho, { query, tamanhoPagina = 50 } = {}) {
  const itens = []
  for (let pagina = 1; ; pagina++) {
    if (pagina > 1) await dormir(300)
    const dados = comoLista(
      await requisitar('GET', caminho, { query: { ...query, pagina }, maxTentativas: 6, maxEsperaMs: 120_000 }),
    )
    itens.push(...dados)
    if (dados.length < tamanhoPagina) break
  }
  return itens
}

/**
 * Varredura INCREMENTAL de uma lista que o Nomus devolve do id mais NOVO pro mais antigo
 * (confirmado em 2026-10-23 pra /apontamentos e /operacoesRoteiroOrdem): busca so as paginas
 * novas, ate achar uma pagina inteira de registros que ja se conhece, e junta com o que ja
 * estava em cache. De ~80 chamadas por atualizacao passa pra 1 ou 2.
 *
 * INCIDENTE (2026-10-22): a varredura completa (77 paginas so de apontamentos) era refeita do
 * zero a cada atualizacao e descartada inteira se UMA pagina falhasse (429 esgotado, queda de
 * conexao) — o cache de apontamentos ficava dias velho e uma OS com 3 etapas ja apontadas
 * (OS 02764) caia na fila "nunca iniciada", sumindo do quadro.
 *
 * Uma varredura completa ainda roda a cada COMPLETO_A_CADA_MS (pega registro que mudou ou foi
 * pra lixeira) e na primeira vez. O que nao e imutavel aqui (ex.: status da operacao) so e
 * atualizado nessa varredura completa.
 */
const COMPLETO_A_CADA_MS = 6 * 60 * 60 * 1000
async function varrerIncremental(chave, caminho) {
  const atual = cache.get(chave)
  const anterior = atual?.valor
  const incremental =
    Array.isArray(anterior) && anterior.length > 0 && atual.completoEm && Date.now() - atual.completoEm < COMPLETO_A_CADA_MS
  if (!incremental) {
    return { __comMeta: true, valor: await requisitarPaginado(caminho), completoEm: Date.now() }
  }

  // Registro que o proprio app acabou de gravar entrou no cache so com o que foi ENVIADO (sem a
  // unidade de medida, que quem preenche e o Nomus): nao conta como conhecido, pra versao do
  // Nomus tomar o lugar dele. Sem isso ele ficava fora das somas de m² ate a varredura completa.
  // Producao sem unidade (vazia, null ou ausente) tambem: sao os gravados antes desta marca.
  const provisorio = (x) => x.provisorio === true || (Number(x.quantidade) > 0 && !x.unidadeMedida)
  const conhecidos = new Set(anterior.filter((x) => !provisorio(x)).map((x) => x.id))
  const novos = []
  for (let pagina = 1; ; pagina++) {
    if (pagina > 1) await dormir(300)
    const dados = comoLista(await requisitar('GET', caminho, { query: { pagina }, maxTentativas: 6, maxEsperaMs: 120_000 }))
    let todosConhecidos = true
    for (const d of dados) {
      if (conhecidos.has(d.id)) continue
      conhecidos.add(d.id)
      novos.push(d)
      todosConhecidos = false
    }
    if (dados.length < 50 || todosConhecidos) break
  }
  const chegaram = new Set(novos.map((x) => x.id))
  const mantidos = anterior.filter((x) => !chegaram.has(x.id))
  return { __comMeta: true, valor: novos.length ? [...novos, ...mantidos] : anterior, completoEm: atual.completoEm }
}

// --- Cache para dados de cadastro e para o roteiro/apontamentos completos -----------
// Ler tudo paginado e caro (dezenas de paginas): o TTL e alto de proposito, seguindo o
// mesmo valor validado por um projeto irmao que ja roda contra este mesmo Nomus.
//
// INCIDENTE (2026-07-15): varios restarts do servidor durante testes zeraram este cache
// (so vivia em memoria) repetidas vezes, forcando uma varredura completa cara a cada
// restart — em cima de uma API ja sob rate limit, isso deixou o kanban sem carregar por um
// bom tempo. Duas mudancas:
//   1. O cache agora persiste em DISCO — sobrevive a um restart do processo.
//   2. Quando existe um valor no cache mas ele esta VENCIDO, devolve o valor antigo NA HORA
//      e atualiza em segundo plano (stale-while-revalidate) — quem pediu nunca fica
//      esperando uma varredura inteira so porque o TTL passou ou o servidor reiniciou. So
//      espera de verdade na PRIMEIRA vez, quando nao ha nada em cache (nem em disco).

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ARQUIVO_CACHE = process.env.ARQUIVO_CACHE_NOMUS
  ? path.resolve(process.env.ARQUIVO_CACHE_NOMUS)
  : path.join(__dirname, '..', 'dados', 'cache-nomus.json')

const cache = new Map()

try {
  const bruto = JSON.parse(fs.readFileSync(ARQUIVO_CACHE, 'utf8'))
  for (const [chave, entrada] of Object.entries(bruto)) cache.set(chave, entrada)
  console.log(`[nomus] cache restaurado do disco: ${cache.size} entrada(s)`)
} catch (erro) {
  if (erro.code !== 'ENOENT') console.warn('[nomus] cache em disco ilegivel, comecando vazio:', erro.message)
}

// Gravar o cache inteiro (varios MB: roteiro + apontamentos + ordens + centenas de pedidos) e
// um JSON.stringify sincrono que trava o event loop — e cada refresh de fundo, de cada
// chave, pedia uma gravacao. Agora so grava no maximo uma vez por janela, e so o estado final.
const GRAVACAO_DEBOUNCE_MS = 10_000
let gravacaoAgendada = false
function persistirCache() {
  if (gravacaoAgendada) return // varias atualizacoes seguidas viram uma gravacao so
  gravacaoAgendada = true
  const timer = setTimeout(() => {
    gravacaoAgendada = false
    try {
      const paraGravar = {}
      for (const [chave, entrada] of cache.entries()) {
        // nunca grava a promise em voo/atualizacao de fundo, so o valor ja resolvido
        if (entrada.valor !== undefined) {
          paraGravar[chave] = {
            valor: entrada.valor,
            expiraEm: entrada.expiraEm,
            atualizadoEm: entrada.atualizadoEm,
            completoEm: entrada.completoEm,
          }
        }
      }
      fs.mkdirSync(path.dirname(ARQUIVO_CACHE), { recursive: true })
      const temporario = `${ARQUIVO_CACHE}.tmp`
      fs.writeFileSync(temporario, JSON.stringify(paraGravar), 'utf8')
      fs.renameSync(temporario, ARQUIVO_CACHE)
    } catch (erro) {
      console.warn('[nomus] falha ao persistir cache em disco:', erro.message)
    }
  }, GRAVACAO_DEBOUNCE_MS)
  timer.unref?.()
}

// Depois de uma atualizacao de fundo que falhou (429, timeout), espera um pouco antes de
// tentar de novo. Sem isso, cada requisicao (varias telas, polling de 30s) e cada tick do
// timer reiniciava a varredura inteira do zero enquanto o Nomus ja estava limitando.
const COOLDOWN_FALHA_MS = 60_000

// Um produtor de varredura incremental devolve { __comMeta, valor, completoEm }: o `valor` e o
// que vai pro cache; `completoEm` registra quando foi a ultima varredura COMPLETA.
function desembrulhar(resultado) {
  if (resultado && resultado.__comMeta) return { valor: resultado.valor, extra: { completoEm: resultado.completoEm } }
  return { valor: resultado, extra: {} }
}

async function comCache(chave, produtor, ttlMsOverride) {
  const agora = Date.now()
  const entrada = cache.get(chave)

  // Fresco: devolve na hora.
  if (entrada && entrada.valor !== undefined && entrada.expiraEm > agora) return entrada.valor

  // Vencido, mas existe um valor (do disco ou de antes): devolve o valor velho JA e
  // atualiza em segundo plano, sem bloquear quem pediu. So um refresh de fundo por vez.
  if (entrada && entrada.valor !== undefined) {
    const emCooldown = entrada.proximaTentativaEm && entrada.proximaTentativaEm > agora
    if (!entrada.atualizandoEmFundo && !emCooldown) {
      const emFundo = produtor()
        .then((resultado) => {
          const { valor, extra } = desembrulhar(resultado)
          cache.set(chave, {
            valor,
            expiraEm: Date.now() + (ttlMsOverride ?? config.cacheTtlMs),
            atualizadoEm: Date.now(),
            ...extra,
          })
          persistirCache()
        })
        .catch((erro) => {
          console.warn(`[nomus] atualizacao em segundo plano de "${chave}" falhou, mantendo dado anterior: ${erro.message}`)
          const atual = cache.get(chave)
          if (atual) {
            cache.set(chave, { ...atual, atualizandoEmFundo: null, proximaTentativaEm: Date.now() + COOLDOWN_FALHA_MS })
          }
        })
      cache.set(chave, { ...entrada, atualizandoEmFundo: emFundo })
    }
    return entrada.valor
  }

  // Nada em cache (nem em disco): so aqui espera de verdade. Compartilha a promise em
  // voo — varias leituras simultaneas na largada viram uma chamada so.
  if (entrada?.emVoo) return entrada.emVoo

  const emVoo = produtor()
    .then((resultado) => {
      const { valor, extra } = desembrulhar(resultado)
      cache.set(chave, {
        valor,
        expiraEm: Date.now() + (ttlMsOverride ?? config.cacheTtlMs),
        atualizadoEm: Date.now(),
        ...extra,
      })
      persistirCache()
      return valor
    })
    .catch((erro) => {
      cache.delete(chave)
      throw erro
    })

  cache.set(chave, { emVoo })
  return emVoo
}

export function limparCache() {
  cache.clear()
  persistirCache()
}

/**
 * "Forcar atualizacao" pro botao do Acompanhamento, quando uma ordem nova nao apareceu
 * ainda e ninguem quer esperar o proximo ciclo de fundo. NAO apaga o cache (isso faria
 * comCache esperar de verdade uma varredura completa antes de responder — sob throttle do
 * Nomus isso trava a chamada por minutos, o mesmo padrao do INCIDENTE 2026-07-27 acima).
 * Em vez disso, so marca como VENCIDAS as chaves passadas: comCache devolve o valor antigo
 * NA HORA (a tela nao trava) e dispara a atualizacao de verdade em segundo plano — a mesma
 * via stale-while-revalidate de sempre, so que sem esperar o TTL de 3min terminar sozinho.
 */
export function forcarAtualizacao(chaves) {
  const agora = Date.now() - 1
  for (const chave of chaves) {
    const entrada = cache.get(chave)
    if (entrada && entrada.valor !== undefined) cache.set(chave, { ...entrada, expiraEm: agora, proximaTentativaEm: 0 })
  }
}

/**
 * Quando "chave" foi buscada de verdade no Nomus pela ULTIMA vez com sucesso — nao quando
 * alguem recebeu a resposta (que pode ter vindo do cache, na hora, mesmo com o dado velho).
 * Usado pra mostrar uma data de atualizacao real na tela (ver /api/kanban em index.js) em
 * vez de "agora", que mentiria sempre que o cache estivesse servindo um valor vencido.
 */
export function ultimaAtualizacao(chave) {
  const entrada = cache.get(chave)
  return entrada?.atualizadoEm ? new Date(entrada.atualizadoEm) : null
}

// Ignora os apontamentos que ESTE app ja mandou pra lixeira, mesmo que o Nomus ainda os devolva
// numa listagem: um apontamento cancelado nunca volta a contar (nem a travar um novo apontamento
// da mesma etapa). Memoiza o resultado — a lista tem milhares de itens e e lida a cada tela.
let ultimaLista = null
let ultimoTamanho = -1
let ultimoFiltrado = null
function semCancelados(lista) {
  const ids = cancelamentos.idsApontamentosCancelados()
  if (ids.size === 0) return lista
  if (lista === ultimaLista && ids.size === ultimoTamanho) return ultimoFiltrado
  ultimaLista = lista
  ultimoTamanho = ids.size
  ultimoFiltrado = lista.filter((a) => !ids.has(Number(a?.id)))
  return ultimoFiltrado
}

export const nomus = {
  async funcionarioPorMatricula(matricula) {
    return comCache(`funcionario:${matricula}`, async () => {
      // Paginado por seguranca: uma empresa com mais de 50 funcionarios ativos faria uma
      // busca sem paginacao nunca achar quem estiver fora da 1a pagina.
      const lista = await requisitarPaginado('/funcionarios', { query: { matricula } })
      return lista.find((f) => String(f.matricula) === String(matricula)) ?? null
    })
  },

  async recursos() {
    return comCache('recursos', async () => requisitarPaginado('/recursos'))
  },

  // Lista completa (nao um so, ver funcionarioPorMatricula acima) — usada pro relatorio de
  // producao resolver nome a partir de idFuncionario. Cache proprio: poucos registros neste
  // Nomus (confirmado: 3), pagina 1 sozinha ja cobre tudo.
  async funcionarios() {
    return comCache('funcionarios:todos', async () => requisitarPaginado('/funcionarios'))
  },

  async atividades(idRecurso) {
    return comCache(`atividades:${idRecurso}`, async () =>
      requisitarPaginado('/atividades', { query: { idRecurso } }),
    )
  },

  /**
   * Roteiro completo, paginado ate o fim e cacheado — e a base do kanban e do resolver de
   * etiqueta. TTL alto (config.cacheTtlMs) porque uma varredura completa custa dezenas de
   * paginas; ver server/config.js.
   */
  async todasOperacoes() {
    return comCache('operacoes:todas', () => varrerIncremental('operacoes:todas', '/operacoesRoteiroOrdem'))
  },

  /**
   * GET paginado com cache, pra endpoints cujo formato de lista o app so descobre em tempo
   * de execucao (ex.: /ordens, usado em pedidos.js pro vinculo do numero do pedido).
   * Cacheado por caminho, entao servir endpoints diferentes nao colide.
   */
  async listaGenerica(caminho) {
    return comCache(`lista:${caminho}`, () => requisitarPaginado(caminho))
  },

  /** UMA pagina, SEM cache — pra quem mantem o proprio cache (ver server/ordens.js). */
  async consultaSemCache(caminho, query) {
    return comoLista(await requisitar('GET', caminho, { query, maxTentativas: 6, maxEsperaMs: 120_000 }))
  },

  /**
   * GET unico, SEM cache, devolvendo o corpo CRU (objeto ou lista) e esperando o 429 passar —
   * pra trabalho de fundo/relatorios, onde vale esperar em vez de falhar (ver relatorioEntregas.js).
   */
  async obterComPaciencia(caminho, query) {
    return requisitar('GET', caminho, { query, maxTentativas: 6, maxEsperaMs: 120_000 })
  },

  /** Valor que ja esta em cache (mesmo vencido), sem nenhuma chamada de rede. */
  espiarCache(chave) {
    return cache.get(chave)?.valor
  },

  /** Todos os valores em cache cuja chave comeca com o prefixo (mesmo vencidos), sem rede. */
  espiarCachePorPrefixo(prefixo) {
    return [...cache.entries()].filter(([chave, e]) => chave.startsWith(prefixo) && e.valor !== undefined).map(([, e]) => e.valor)
  },

  /**
   * Busca UM registro por id, sem paginar (usado por /pedidos, que aceita busca direta por
   * id mas cuja listagem completa tem milhares de registros e e fortemente limitada por
   * rate limit — nunca listar /pedidos inteiro). ttlMs default bem mais longo: pedido
   * raramente muda depois de criado.
   *
   * `maxTentativas` baixo (default 1, sem retry) porque quem chama isto em lote (ex.:
   * pedidos.js resolvendo centenas de ordens) trata uma falha como "tenta de novo no
   * proximo ciclo de cache", nao como erro fatal — insistir 3x por item, sem essa opcao,
   * foi o que transformou um 429 isolado numa avalanche (ver historico).
   */
  async porId(caminho, id, { ttlMs = 24 * 60 * 60 * 1000, maxTentativas = 1 } = {}) {
    return comCache(
      `porId:${caminho}:${id}`,
      () => requisitar('GET', `${caminho}/${id}`, { maxTentativas }),
      ttlMs,
    )
  },

  /**
   * Um produto por id (dados comerciais/fiscais — inclui `siglaUnidadeMedida`, que a lista
   * de materiais abaixo nao devolve por componente). TTL longo: um produto quase nao muda.
   */
  async produtoPorId(idProduto) {
    return nomus.porId('/produtos', idProduto)
  },

  /**
   * Componentes da lista de materiais (BOM) de UM produto pai — CONFIRMADO contra o Nomus
   * real em 2026-07-20 (endpoint "Lista de materiais" / "Componentes da lista de
   * materiais" da documentacao Nomus): GET /componentesListaMateriais?query=produtoPai.id=N
   * devolve os componentes diretos (materia-prima ou semi-acabado) e a quantidade
   * necessaria de cada um pra produzir `listaMateriais.qtdeBase` unidades do pai. Um
   * componente com `produtoComponente.produtoFantasma=true` e ele mesmo uma lista de
   * materiais (semi-acabado) — quem consome isto precisa descer recursivamente (ver
   * server/materiais.js). TTL longo: uma receita de produto quase nunca muda.
   */
  async componentesDeProduto(idProduto) {
    return comCache(
      `componentesListaMateriais:${idProduto}`,
      () => requisitarPaginado('/componentesListaMateriais', { query: { query: `produtoPai.id=${idProduto}` } }),
      24 * 60 * 60 * 1000,
    )
  },

  /** O que ja foi gravado no Nomus. Define quais etapas contam como concluidas. */
  async apontamentos() {
    const lista = await comCache('apontamentos', () => varrerIncremental('apontamentos', '/apontamentos'))
    return semCancelados(lista)
  },

  /**
   * Apontamentos JA gravados de UMA operacao, direto no Nomus (sem cache) — e o que a trava de
   * duplicidade consulta (ver server/duplicidade.js): o cache de /apontamentos pode estar
   * alguns minutos atras de um apontamento lancado por outro terminal ou direto no Nomus.
   * Espera curta no 429 (e uma chamada interativa, o operador esta na tela).
   */
  async apontamentosDaOperacao(idOperacaoOrdem) {
    const lista = comoLista(
      await requisitar('GET', '/apontamentos', {
        query: { query: `idOperacaoOrdem==${Number(idOperacaoOrdem)}`, pagina: 1 },
        maxTentativas: 3,
        maxEsperaMs: 20_000,
      }),
    )
    return semCancelados(lista)
  },

  /**
   * Move UM apontamento pra lixeira do Nomus ("desativa" — nao apaga de vez). Endpoint da
   * documentacao oficial: PUT /apontamentos/moverParaLixeira/{id}, 204 sem corpo na resposta.
   * Testado no Nomus real: sem corpo na REQUISICAO ele responde 500; com `{}` + Content-Type
   * JSON responde 204. E o GET depois ainda devolve o registro (por isso o filtro por ids cancelados).
   */
  async moverApontamentoParaLixeira(id) {
    await requisitar('PUT', `/apontamentos/moverParaLixeira/${Number(id)}`, {
      body: {},
      maxTentativas: 3,
      maxEsperaMs: 20_000,
    })
  },

  /** Tira um apontamento (ja cancelado) da lista em cache, sem esperar a proxima atualizacao. */
  esquecerApontamento(id) {
    const atual = cache.get('apontamentos')
    if (atual && Array.isArray(atual.valor)) {
      cache.set('apontamentos', { ...atual, valor: atual.valor.filter((a) => Number(a.id) !== Number(id)) })
      persistirCache()
    }
  },

  async criarApontamento(payload) {
    const criado = await requisitar('POST', '/apontamentos', { body: payload })
    // Sem isto o kanban continuaria mostrando a etapa como pendente ate o cache vencer, e
    // o card so andaria de coluna so depois do TTL longo do cache paginado.
    // Em vez de apagar (o proximo leitor esperaria uma varredura completa de /apontamentos),
    // acrescenta o registro na lista em cache e marca como vencida: o card anda na hora e a
    // lista de verdade chega por stale-while-revalidate.
    const atual = cache.get('apontamentos')
    if (atual && Array.isArray(atual.valor)) {
      const registro = { ...payload, ...(criado && typeof criado === 'object' ? criado : {}), provisorio: true }
      cache.set('apontamentos', { ...atual, valor: [...atual.valor, registro], expiraEm: 0, proximaTentativaEm: 0 })
    } else {
      cache.delete('apontamentos')
    }
    return criado
  },
}

/**
 * O agendamento de fundo (roteiro/apontamentos/ordens/pedidos, tudo num timer SO e
 * SEQUENCIAL) vive em server/index.js (iniciarAtualizacaoDeFundo) — nao aqui. Ter dois
 * timers independentes (um so pra isto, outro so pra pedidos.js) foi o que causou o
 * INCIDENTE (2026-08-07): ambos com a mesma cadencia, disparando quase juntos a cada ciclo,
 * dobraram a carga simultanea sobre a mesma cota do Nomus (ver index.js pro relato
 * completo).
 */
