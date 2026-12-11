import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config, validarConfig } from './config.js'
import { nomus, NomusError, ultimaAtualizacao, forcarAtualizacao } from './nomus.js'
import { resolverOperacao, ResolucaoError } from './resolver.js'
import { andamento, PRODUZINDO, PAUSADO } from './andamento.js'
import PDFDocument from 'pdfkit'
import crypto from 'node:crypto'
import { montarKanban, semRoteiro } from './kanban.js'
import { montarRelatorioProducao } from './relatorioProducao.js'
import { somarLancamentosManuais } from './lancamentosManuais.js'
import { gerarPdfRelatorioProducao } from './relatorioProducaoPdf.js'
import { resolverRecursoDaOperacao } from './recursos.js'
import { situacaoDaOrdem, idsRecusadosPeloNomus, pedirTextoDasOrdens } from './ordens.js'
import { apontamentosDaOperacao, mensagemProcessoJaApontado, processoSemTravas } from './duplicidade.js'
import { validarQuantidade, somarQuantidadeApontada, mensagemQuantidadeAcima } from './quantidade.js'
import { mapaPedidosPorOrdem, buscarPedidoPorCodigo, ultimaAtualizacaoOrdens, forcarOrdensRecentes } from './pedidos.js'
import { planejamento, REGEX_DATA } from './planejamento.js'
import { pedidosOcultos } from './pedidosOcultos.js'
import { materiaisParaItens } from './materiais.js'
import { sugerirPlanejamento } from './ia.js'
import { AppError, asyncRoute } from './erros.js'
import { caminhoes } from './caminhoes.js'
import { eps, resumirEps, tipoPorId } from './eps.js'
import { almoxarifado } from './almoxarifado.js'
import { limparSenha } from './senha.js'
import { gerarPdfEtiquetas } from './almoxarifadoPdf.js'
import * as formularioRnc from './rnc.js'
import { gerarPdfRnc } from './rncPdf.js'
import { motoristas } from './motoristas.js'
import { entregas } from './entregas.js'
import { materiaisConhecidos, pedirMateriais, areasPorCategoria } from './materiaisPedido.js'
import { iniciarRelatorio, obterTrabalho } from './relatorioEntregas.js'
import { cancelamentos } from './cancelamentos.js'
import { motivoLocalPorId, motivosDaTela, segmentosParaNomus } from './paradasLocais.js'
import { paradas, resumirParadas } from './paradas.js'

// Pedidos das entregas, das mais recentes pras mais antigas (o que a tela mostra primeiro sai antes).
function pedidosMaisRecentesPrimeiro(lista) {
  return [...lista].sort((a, b) => String(b.data).localeCompare(String(a.data))).map((e) => e.pedido)
}

try {
  validarConfig()
} catch (erro) {
  console.error(erro.message)
  process.exit(1)
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const app = express()
app.use(express.json({ limit: '256kb' }))

// Registrado ANTES das rotas: toda escrita invalida o quadro em cache (ver montarQuadroAtual).
app.use((req, res, next) => {
  if (req.method !== 'GET') {
    invalidarQuadro()
    res.on('finish', invalidarQuadro)
  }
  next()
})

/**
 * So pro boot do terminal (GET /api/terminal, ver App.jsx): confirma que a conexao com o
 * Nomus funciona usando a matricula fixa do .env como referencia. NAO e mais quem assina os
 * apontamentos — isso agora e por operador, ver resolverFuncionarioPorMatricula abaixo. Um
 * erro aqui e sempre do SERVIDOR (a matricula de referencia esta errada no .env), por isso
 * NomusError com status 500 continua fazendo sentido.
 */
async function funcionarioDoTerminal() {
  const funcionario = await nomus.funcionarioPorMatricula(config.matricula)
  if (!funcionario) {
    throw new NomusError(`Nenhum funcionario com a matricula ${config.matricula} no Nomus.`, {
      status: 500,
    })
  }
  if (funcionario.ativo === false) {
    throw new NomusError(`O funcionario ${funcionario.nome} esta inativo no Nomus.`, { status: 500 })
  }
  return funcionario
}

/**
 * Quem assina o apontamento: a matricula que o OPERADOR bipou no cracha (ver
 * TelaLeitura.jsx), uma por pessoa — nao mais a matricula fixa do terminal em .env. Erro
 * aqui e do OPERADOR (bipou errado, ou esta inativo no Nomus), por isso AppError 400/403 em
 * vez do NomusError 500 de funcionarioDoTerminal (aquele e erro de configuracao do servidor).
 */
async function resolverFuncionarioPorMatricula(matricula) {
  const alvo = String(matricula ?? '').trim()
  if (!alvo) {
    throw new AppError('Leia o crachá (matrícula do colaborador) antes de iniciar.', 400, 'MATRICULA_OBRIGATORIA')
  }
  const funcionario = await nomus.funcionarioPorMatricula(alvo)
  if (!funcionario) {
    throw new AppError(`Nenhum colaborador com a matrícula ${alvo} no Nomus.`, 404, 'MATRICULA_INVALIDA')
  }
  if (funcionario.ativo === false) {
    throw new AppError(`${funcionario.nome} está inativo no Nomus.`, 403, 'FUNCIONARIO_INATIVO')
  }
  return funcionario
}

/**
 * Trava: o mesmo processo da mesma ordem so pode ser apontado UMA vez (ver server/duplicidade.js).
 * Confere primeiro a lista em cache (instantaneo — inclui o que este servidor acabou de gravar)
 * e depois pergunta ao Nomus direto pra esse processo, que pega o que o cache ainda nao viu.
 * Se o Nomus nao responder, vale o que o cache disse: nao trava o operador por causa de um 429.
 */
async function garantirProcessoNaoApontado(operacao) {
  const id = operacao.idOperacaoOrdem
  let existentes = apontamentosDaOperacao(await nomus.apontamentos().catch(() => []), id)
  if (existentes.length === 0) {
    existentes = apontamentosDaOperacao(await nomus.apontamentosDaOperacao(id).catch(() => []), id)
  }
  if (existentes.length > 0) {
    throw new AppError(mensagemProcessoJaApontado(operacao, existentes), 409, 'PROCESSO_JA_APONTADO')
  }
}

/**
 * Atividade do apontamento — sempre dentro do recurso ja resolvido.
 *
 * Como o terminal aponta todos os setores, um id fixo em .env valeria so pra um recurso
 * (atividade pertence a um recurso). Por isso o padrao casa por NOME: "Producao" existe em
 * varios recursos com ids diferentes, e e isso que um terminal unico precisa.
 */
async function resolverAtividade(idRecurso, idAtividadePedida) {
  const atividades = (await nomus.atividades(idRecurso)).filter((a) => a.ativo !== false)

  if (atividades.length === 0) {
    throw new AppError(
      `O recurso ${idRecurso} nao tem nenhuma atividade ativa no Nomus. Cadastre uma antes de apontar.`,
      500,
    )
  }

  if (idAtividadePedida) {
    const escolhida = atividades.find((a) => Number(a.id) === Number(idAtividadePedida))
    if (!escolhida) throw new AppError(`Atividade ${idAtividadePedida} nao existe neste recurso.`)
    return escolhida
  }

  if (config.atividadePadrao) {
    const alvo = config.atividadePadrao.trim().toLowerCase()
    const padrao = atividades.find((a) => a.nome?.trim().toLowerCase() === alvo)
    // Nao achou neste recurso: cai pros criterios abaixo em vez de travar o apontamento.
    if (padrao) return padrao
  }

  if (atividades.length === 1) return atividades[0]

  // A tela trata este codigo abrindo o seletor de atividade — nao e um beco sem saida.
  // Vai junto o idRecurso: o terminal nao o escolhe mais, entao so o servidor sabe qual e.
  const erro = new AppError(
    `Esta estação tem ${atividades.length} atividades. Escolha qual será apontada.`,
    409,
    'ATIVIDADE_INDEFINIDA',
  )
  erro.idRecurso = idRecurso
  throw erro
}

/**
 * Hora local "YYYY-MM-DDTHH:mm:ss" — formato interno do app (segmentos, cronometro,
 * comparacoes). NAO e o que o Nomus aceita no POST — ver paraFormatoNomus() abaixo.
 * Usado internamente porque ordena certo como string (BR "DD/MM/YYYY" nao ordena).
 */
function agoraLocalISO(data = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return (
    `${data.getFullYear()}-${p(data.getMonth() + 1)}-${p(data.getDate())}` +
    `T${p(data.getHours())}:${p(data.getMinutes())}:${p(data.getSeconds())}`
  )
}

/**
 * CONFIRMADO com um POST de teste real contra o Nomus de producao em 2026-07-15 (ver
 * ferramentas/teste-formato-data.js): o POST /apontamentos exige "DD/MM/YYYY HH:mm:ss",
 * nao ISO — apesar do exemplo do prompt original mostrar ISO. Um payload em ISO e
 * recusado com HTTP 406 ("campo preenchido em formato incorreto"), entao o risco nao era
 * gravar data errada silenciosamente — mas ainda assim tinha que ser corrigido, ou nenhum
 * apontamento seria gravado. So converte NA BORDA, ao montar o payload — o resto do app
 * segue em ISO internamente.
 */
function paraFormatoNomus(localISO) {
  const [data, hora] = localISO.split('T')
  const [ano, mes, dia] = data.split('-')
  return `${dia}/${mes}/${ano} ${hora}`
}

const DATA_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/

/**
 * O fim do apontamento e o instante em que o operador tocou em FINALIZAR, nao o do
 * Confirmar: quando a atividade exige quantidade, os segundos gastos digitando nao podem
 * virar tempo produzido. A tela manda o instante do toque e o servidor confere se ele faz
 * sentido — fora da janela (relogio do terminal errado, tela parada), vale o horario daqui.
 */
function instanteFinalValido(instante, inicioDoSegmento) {
  if (!DATA_HORA.test(instante ?? '')) return null
  const agora = agoraLocalISO()
  if (instante > agora) return null // futuro
  if (inicioDoSegmento && instante < inicioDoSegmento) return null // antes de comecar
  return instante
}

// --- Terminal ------------------------------------------------------------------------
app.get(
  '/api/terminal',
  asyncRoute(async (_req, res) => {
    const funcionario = await funcionarioDoTerminal()

    res.json({
      funcionario: { id: funcionario.id, nome: funcionario.nome, matricula: funcionario.matricula },
      limiteApontamentosSimultaneos: 0,
    })
  }),
)

const paraTela = (a) => ({
  id: a.id,
  nome: a.nome,
  aptQtdProduzida: a.aptQtdProduzida ?? false,
  aptPercentualProdAndamento: a.aptPercentualProdAndamento ?? false,
  tratamentoQtde: a.tratamentoQtde ?? null,
})

app.get(
  '/api/atividades',
  asyncRoute(async (req, res) => {
    const idRecurso = Number(req.query.idRecurso)
    if (!Number.isFinite(idRecurso)) throw new AppError('Parametro idRecurso e obrigatorio.')
    const atividades = await nomus.atividades(idRecurso)
    res.json(atividades.filter((a) => a.ativo !== false).map(paraTela))
  }),
)

/**
 * Motivos de parada — sao atividades do proprio Nomus, entao a parada vira apontamento de
 * verdade no ERP e o supervisor ve o motivo em relatorio.
 *
 * A API nao tem flag "isto e uma parada". O criterio usado: quem PARA nao produz peca,
 * entao atividade que pede quantidade ou percentual (Producao, Retrabalho) nao e motivo de
 * parada. Sem esse filtro a tela ofereceria "pausar por motivo: Producao".
 * NOMUS_ATIVIDADES_PARADA (nomes separados por virgula) fixa a lista quando o cadastro nao
 * seguir essa logica.
 */
app.get(
  '/api/motivos-parada',
  asyncRoute(async (req, res) => {
    const idOperacaoOrdem = Number(req.query.idOperacaoOrdem)
    const aberto = andamento.porOperacao(idOperacaoOrdem)
    if (!aberto) throw new AppError('Este processo nao esta em andamento.', 409, 'NAO_INICIADO')

    const atividades = (await nomus.atividades(aberto.idRecurso)).filter((a) => a.ativo !== false)
    const permitidos = config.atividadesParada

    const motivos = atividades
      .filter((a) => Number(a.id) !== Number(aberto.idAtividade)) // nao pausar "para" o que ja faz
      .filter((a) =>
        permitidos
          ? permitidos.includes(a.nome?.trim().toLowerCase())
          : !a.aptQtdProduzida && !a.aptPercentualProdAndamento,
      )

    // Falta de material e Pausa para refeicao existem so no app (ver server/paradasLocais.js).
    res.json(motivosDaTela(motivos.map(paraTela)))
  }),
)

/** Historico das pausas no periodo (AAAA-MM-DD): lista + total e quebra por motivo/setor/colaborador. */
app.get(
  '/api/paradas',
  asyncRoute(async (req, res) => {
    const lista = paradas.listar({ inicio: req.query.inicio, fim: req.query.fim })
    res.json({ lista, resumo: resumirParadas(lista) })
  }),
)

// --- Leitura dos dois codigos de barras ----------------------------------------------
app.post(
  '/api/resolver-operacao',
  asyncRoute(async (req, res) => {
    const { codigoOrdem, codigoProcesso } = req.body ?? {}
    const operacao = await resolverOperacao(codigoOrdem, codigoProcesso)
    res.json({ ...operacao, emAndamento: andamento.porOperacao(operacao.idOperacaoOrdem) })
  }),
)

// --- Iniciar / Finalizar --------------------------------------------------------------
app.get('/api/andamento', (_req, res) => res.json(andamento.listar()))

app.post(
  '/api/iniciar',
  asyncRoute(async (req, res) => {
    const { codigoOrdem, codigoProcesso, idAtividade, matricula } = req.body ?? {}
    const operacao = await resolverOperacao(codigoOrdem, codigoProcesso)

    // O recurso sai do centro de trabalho da etapa lida, nao do terminal: uma unica maquina
    // aponta as ordens de todos os setores.
    const recurso = await resolverRecursoDaOperacao(operacao)
    const idRecurso = recurso.id

    const jaAberto = andamento.porOperacao(operacao.idOperacaoOrdem)

    // Iniciar sobre um processo pausado = retomar: fecha o segmento de parada e volta a produzir.
    if (jaAberto?.estado === PAUSADO) {
      const retomado = andamento.fecharSegmento(jaAberto.id, agoraLocalISO(), {
        estado: PRODUZINDO,
        inicio: agoraLocalISO(),
      })
      console.log(`[retomar] ${retomado.nomeOrdem}/${retomado.operacao} apos ${jaAberto.paradaAtual?.nomeAtividade}`)
      return res.status(200).json({ ...retomado, retomado: true })
    }

    if (jaAberto) {
      throw new AppError(
        `A ordem ${operacao.nomeOrdem} / processo ${operacao.operacao} ja esta em producao desde ${jaAberto.dataHoraInicial.slice(11, 16)}` +
          (jaAberto.nomeFuncionario ? ` (${jaAberto.nomeFuncionario})` : '') +
          '.',
        409,
        'JA_EM_ANDAMENTO',
      )
    }

    // So aqui (depois do "retomar"): um processo pausado ainda esta aberto e nao conta como apontado.
    if (!processoSemTravas(operacao)) await garantirProcessoNaoApontado(operacao)

    const [funcionario, atividade] = await Promise.all([
      resolverFuncionarioPorMatricula(matricula),
      resolverAtividade(idRecurso, idAtividade),
    ])

    const registro = andamento.iniciar({
      idOperacaoOrdem: operacao.idOperacaoOrdem,
      idOrdem: operacao.idOrdem,
      nomeOrdem: operacao.nomeOrdem,
      operacao: operacao.operacao,
      descricao: operacao.descricao,
      idRecurso,
      nomeRecurso: recurso.nome,
      idAtividade: atividade.id,
      nomeAtividade: atividade.nome,
      idFuncionario: funcionario.id,
      nomeFuncionario: funcionario.nome,
      dataHoraInicial: agoraLocalISO(),
    })

    console.log(`[iniciar] ${registro.nomeOrdem}/${registro.operacao} por ${registro.nomeFuncionario}`)
    res.status(201).json(registro)
  }),
)

app.post(
  '/api/pausar',
  asyncRoute(async (req, res) => {
    const { codigoOrdem, codigoProcesso, idAtividadeParada } = req.body ?? {}
    const operacao = await resolverOperacao(codigoOrdem, codigoProcesso)

    const aberto = andamento.porOperacao(operacao.idOperacaoOrdem)
    if (!aberto) {
      throw new AppError(
        `A ordem ${operacao.nomeOrdem} / processo ${operacao.operacao} nao esta em producao. Nao ha o que pausar.`,
        409,
        'NAO_INICIADO',
      )
    }
    if (aberto.estado === PAUSADO) {
      throw new AppError(
        `Este processo ja esta parado desde ${aberto.dataHoraInicial.slice(11, 16)} (${aberto.paradaAtual?.nomeAtividade}). Use Iniciar para retomar.`,
        409,
        'JA_PAUSADO',
      )
    }

    const parada =
      motivoLocalPorId(idAtividadeParada) ??
      (await nomus.atividades(aberto.idRecurso)).find((a) => Number(a.id) === Number(idAtividadeParada))
    if (!parada) throw new AppError('Escolha um motivo de parada.', 400, 'MOTIVO_INDEFINIDO')

    // Nada vai pro Nomus agora: so fecha o segmento de producao e abre um de parada. Gravar
    // aqui faria o kanban tratar a etapa como concluida e mover o card no meio do almoco.
    const pausado = andamento.fecharSegmento(aberto.id, agoraLocalISO(), {
      estado: PAUSADO,
      paradaAtual: { idAtividade: parada.id, nomeAtividade: parada.nome, local: parada.local === true },
      inicio: agoraLocalISO(),
    })

    console.log(`[pausar] ${pausado.nomeOrdem}/${pausado.operacao} — ${parada.nome}`)
    res.json(pausado)
  }),
)

app.post(
  '/api/finalizar',
  asyncRoute(async (req, res) => {
    const { codigoOrdem, codigoProcesso, quantidade, percentualProdutoAndamento, instanteFinal } =
      req.body ?? {}
    const operacao = await resolverOperacao(codigoOrdem, codigoProcesso)

    const aberto = andamento.porOperacao(operacao.idOperacaoOrdem)
    if (!aberto) {
      throw new AppError(
        `A ordem ${operacao.nomeOrdem} / processo ${operacao.operacao} nao esta em producao. Inicie antes de finalizar.`,
        409,
        'NAO_INICIADO',
      )
    }

    const atividade = (await nomus.atividades(aberto.idRecurso)).find(
      (a) => Number(a.id) === Number(aberto.idAtividade),
    )

    // A atividade decide o que o Nomus exige; a tela pergunta so quando e necessario.
    if (atividade?.aptQtdProduzida && !(Number(quantidade) > 0)) {
      throw new AppError(
        `A atividade "${atividade.nome}" exige a quantidade produzida.`,
        422,
        'QUANTIDADE_OBRIGATORIA',
      )
    }
    if (atividade?.aptPercentualProdAndamento && !Number.isFinite(Number(percentualProdutoAndamento))) {
      throw new AppError(
        `A atividade "${atividade.nome}" exige o percentual concluido.`,
        422,
        'PERCENTUAL_OBRIGATORIO',
      )
    }

    // Trava: nao aponta mais do que a quantidade da ordem (ja descontado o que ja foi gravado
    // pra esta etapa). Fica ANTES de fechar o segmento: o recusado continua aberto no terminal
    // e o operador so corrige a quantidade e finaliza de novo. Num retry (algum segmento ja
    // enviado) nao revalida — aquela quantidade o Nomus ja aceitou, e contaria em dobro.
    if (!processoSemTravas(operacao) && Number(quantidade) > 0 && !aberto.segmentos?.some((seg) => seg.enviado)) {
      const jaApontada = somarQuantidadeApontada(apontamentosDaOperacao(await nomus.apontamentos().catch(() => []), operacao.idOperacaoOrdem))
      const veredito = validarQuantidade({ quantidade: Number(quantidade), qtdePlanejada: operacao.qtdePlanejada, jaApontada })
      if (!veredito.ok) {
        throw new AppError(mensagemQuantidadeAcima(operacao, quantidade, veredito, jaApontada), 422, 'QUANTIDADE_ACIMA_DA_ORDEM')
      }
    }

    // Fecha o intervalo em curso: agora todo o trabalho esta em `segmentos`.
    const fim = instanteFinalValido(instanteFinal, aberto.dataHoraInicial) ?? agoraLocalISO()
    const registro = andamento.fecharSegmento(aberto.id, fim)

    // Segmento de duracao zero (retomou e finalizou no mesmo segundo) nao diz nada e o Nomus
    // pode recusar — o que derrubaria o Finalizar com os anteriores ja gravados e sem como
    // desfazer. Se TODOS forem zero, manda um: sem apontamento a etapa nunca conclui.
    // O indice ORIGINAL viaja junto: e ele que marcarEnviado usa, e filtrar desalinharia o
    // retry, que passaria a marcar o segmento errado.
    // Pausa local (Falta de material / refeicao) nao tem atividade no Nomus e nao e enviada.
    const aEnviar = segmentosParaNomus(registro.segmentos)

    // A quantidade vai toda no ULTIMO segmento de producao. Reparti-la entre os intervalos
    // seria inventar dado — ninguem sabe quanto saiu antes e depois do almoco. O total da
    // operacao fica correto, que e o que o Nomus soma.
    const ultimaProducao = aEnviar.filter(({ seg }) => seg.tipo === 'PRODUCAO').at(-1)?.i

    const enviados = []
    for (const { seg, i } of aEnviar) {
      if (seg.enviado) continue // retry: nao reenvia o que o Nomus ja gravou

      const ultimo = i === ultimaProducao
      const payload = {
        dataHoraInicial: paraFormatoNomus(seg.inicio),
        dataHoraFinal: paraFormatoNomus(seg.fim),
        idAtividade: Number(seg.idAtividade),
        idFuncionario: Number(registro.idFuncionario),
        idOperacaoOrdem: Number(registro.idOperacaoOrdem),
        idRecurso: Number(registro.idRecurso),
        percentualProdutoAndamento: ultimo ? Number(percentualProdutoAndamento ?? 0) : 0,
        quantidade: ultimo ? Number(quantidade ?? 0) : 0,
        unidadeMedida: '',
        unidadesMedidaSecundarias: [],
      }

      // Se o segundo POST falhar, o primeiro ja esta no Nomus e nao ha endpoint pra desfazer.
      // Marcar um a um garante que o retry mande so o que falta, sem duplicar.
      await nomus.criarApontamento(payload)
      andamento.marcarEnviado(registro.id, i)
      enviados.push(payload)
    }

    // So sai do store depois que TODOS os segmentos entraram no Nomus.
    andamento.remover(registro.id)

    // Historico das pausas (inclui as do app, que nao existem no Nomus). Ja gravou no Nomus: se
    // isto falhar, so avisa — nao pode fazer o operador repetir um Finalizar que deu certo.
    try {
      paradas.registrar(registro)
    } catch (erro) {
      console.error('[paradas] nao consegui guardar o historico das pausas:', erro.message)
    }

    console.log(
      `[finalizar] ${registro.nomeOrdem}/${registro.operacao} — ${enviados.length} apontamento(s) gravado(s)`,
    )
    res.status(201).json({ registro, apontamentos: enviados })
  }),
)

app.delete(
  '/api/andamento/:id',
  asyncRoute(async (req, res) => {
    if (!andamento.remover(req.params.id)) throw new AppError('Apontamento em andamento nao encontrado.', 404)
    res.status(204).end()
  }),
)

// --- Cancelar apontamento --------------------------------------------------------------
// Botao "Cancelar apontamento" da tela de leitura: o operador le a ordem + a etapa (como nos
// outros botoes) e escolhe entre DESCARTAR o processo que ainda esta aberto no terminal (nunca
// foi pro Nomus) ou mandar pra LIXEIRA do Nomus os apontamentos ja gravados daquela etapa
// (PUT /apontamentos/moverParaLixeira/{id} — "desativa", nao apaga de vez). Tudo fica registrado
// em dados/cancelamentos.json (quem, quando, o que era, motivo). Depois e so apontar de novo.

async function nomeDoFuncionario(id) {
  try {
    const lista = await nomus.funcionarios()
    return lista.find((f) => Number(f.id) === Number(id))?.nome ?? null
  } catch {
    return null
  }
}

/** Apontamentos gravados da etapa: direto no Nomus (o cache pode estar atras); cai no cache se ele nao responder. */
async function gravadosDaEtapa(idOperacaoOrdem) {
  let lista
  try {
    lista = await nomus.apontamentosDaOperacao(idOperacaoOrdem)
  } catch {
    lista = await nomus.apontamentos()
  }
  return apontamentosDaOperacao(lista, idOperacaoOrdem)
}

const resumoDoApontamento = (a, nomeFuncionario) => ({
  id: Number(a.id),
  dataHoraInicial: a.dataHoraInicial ?? null,
  dataHoraFinal: a.dataHoraFinal ?? null,
  quantidade: Number(a.quantidade) || 0,
  unidadeMedida: a.unidadeMedida ?? null,
  idFuncionario: a.idFuncionario ?? null,
  nomeFuncionario: nomeFuncionario ?? null,
})

async function quemCancelou(matricula) {
  const m = String(matricula ?? '').trim()
  if (!m) return { matricula: null, nome: null }
  try {
    const f = await nomus.funcionarioPorMatricula(m)
    return { matricula: m, nome: f?.nome ?? null }
  } catch {
    return { matricula: m, nome: null }
  }
}

app.post(
  '/api/cancelar/consultar',
  asyncRoute(async (req, res) => {
    const { codigoOrdem, codigoProcesso } = req.body ?? {}
    const operacao = await resolverOperacao(codigoOrdem, codigoProcesso)
    const aberto = andamento.porOperacao(operacao.idOperacaoOrdem)
    const gravados = await gravadosDaEtapa(operacao.idOperacaoOrdem)
    const nomes = new Map()
    for (const a of gravados) if (a.idFuncionario != null && !nomes.has(a.idFuncionario)) nomes.set(a.idFuncionario, await nomeDoFuncionario(a.idFuncionario))
    res.json({
      operacao: {
        idOperacaoOrdem: operacao.idOperacaoOrdem,
        nomeOrdem: operacao.nomeOrdem,
        operacao: operacao.operacao,
        descricao: operacao.descricao,
      },
      emAndamento: aberto
        ? { id: aberto.id, estado: aberto.estado, dataHoraInicial: aberto.dataHoraInicial, nomeFuncionario: aberto.nomeFuncionario ?? null }
        : null,
      gravados: gravados.map((a) => resumoDoApontamento(a, nomes.get(a.idFuncionario))),
    })
  }),
)

app.post(
  '/api/cancelar/em-andamento',
  asyncRoute(async (req, res) => {
    const { codigoOrdem, codigoProcesso, matricula, motivo } = req.body ?? {}
    const operacao = await resolverOperacao(codigoOrdem, codigoProcesso)
    const aberto = andamento.porOperacao(operacao.idOperacaoOrdem)
    if (!aberto) throw new AppError('Esta etapa nao esta em andamento no terminal.', 404, 'NAO_INICIADO')
    andamento.remover(aberto.id)
    cancelamentos.registrar({
      tipo: 'EM_ANDAMENTO',
      ordem: operacao.nomeOrdem,
      operacao: operacao.operacao,
      descricao: operacao.descricao,
      idOperacaoOrdem: operacao.idOperacaoOrdem,
      iniciadoEm: aberto.dataHoraInicial,
      iniciadoPor: aberto.nomeFuncionario ?? null,
      cancelouPor: await quemCancelou(matricula),
      motivo: typeof motivo === 'string' ? motivo.slice(0, 200) : null,
    })
    console.log(`[cancelar] em andamento descartado: ${operacao.nomeOrdem}/${operacao.operacao}`)
    res.json({ ok: true })
  }),
)

app.post(
  '/api/cancelar/gravados',
  asyncRoute(async (req, res) => {
    const { codigoOrdem, codigoProcesso, ids, matricula, motivo } = req.body ?? {}
    const operacao = await resolverOperacao(codigoOrdem, codigoProcesso)
    const pedidos = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter(Number.isFinite))]
    if (pedidos.length === 0) throw new AppError('Escolha ao menos um apontamento para cancelar.', 400)

    // So cancela apontamentos DESTA etapa: o id vem do navegador, nao se confia nele.
    const daEtapa = new Map((await gravadosDaEtapa(operacao.idOperacaoOrdem)).map((a) => [Number(a.id), a]))
    const estranhos = pedidos.filter((id) => !daEtapa.has(id))
    if (estranhos.length > 0) {
      throw new AppError(`O apontamento ${estranhos.join(', ')} nao pertence a esta etapa (ou ja foi cancelado).`, 400, 'APONTAMENTO_DE_OUTRA_ETAPA')
    }

    const cancelados = []
    const falhas = []
    for (const id of pedidos) {
      try {
        await nomus.moverApontamentoParaLixeira(id)
        nomus.esquecerApontamento(id)
        cancelados.push(id)
      } catch (erro) {
        falhas.push({ id, motivo: erro.message })
      }
    }
    const nomes = new Map()
    const removidos = []
    for (const id of cancelados) {
      const a = daEtapa.get(id)
      if (a.idFuncionario != null && !nomes.has(a.idFuncionario)) nomes.set(a.idFuncionario, await nomeDoFuncionario(a.idFuncionario))
      removidos.push(resumoDoApontamento(a, nomes.get(a.idFuncionario)))
    }
    if (cancelados.length > 0 || falhas.length > 0) {
      cancelamentos.registrar({
        tipo: 'GRAVADO',
        ordem: operacao.nomeOrdem,
        operacao: operacao.operacao,
        descricao: operacao.descricao,
        idOperacaoOrdem: operacao.idOperacaoOrdem,
        cancelados,
        falhas,
        removidos,
        cancelouPor: await quemCancelou(matricula),
        motivo: typeof motivo === 'string' ? motivo.slice(0, 200) : null,
      })
      console.log(`[cancelar] ${operacao.nomeOrdem}/${operacao.operacao}: ${cancelados.length} apontamento(s) para a lixeira do Nomus, ${falhas.length} falha(s)`)
    }
    if (cancelados.length === 0) {
      throw new AppError(`Nao foi possivel cancelar no Nomus: ${falhas.map((f) => f.motivo).join('; ')}`, 502, 'FALHA_AO_CANCELAR')
    }
    res.json({ cancelados, falhas })
  }),
)

// --- Kanban ---------------------------------------------------------------------------
// Sequencial, nao Promise.all: cada uma dessas pagina sozinha com sua propria pausa entre
// paginas, mas rodando as tres AO MESMO TEMPO a taxa de requisicoes somada ao Nomus
// triplica — foi isso que manteve o 429 mesmo depois de pausar cada uma individualmente
// (ver incidente 2026-07-15). So importa no boot frio (tudo sem cache); com o cache quente
// (a maioria das vezes) isso e essencialmente instantaneo dos tres jeitos, entao nao ha
// custo real em serializar. Compartilhado com /api/planejamento/sugestao (ver server/ia.js).
async function calcularQuadro() {
  const operacoes = await nomus.todasOperacoes()
  const apontamentos = await nomus.apontamentos()
  // As ordens que o quadro mostra entram na frente da fila de busca de ordens (server/ordens.js).
  const pedidosPorOrdem = await mapaPedidosPorOrdem(operacoes.map((o) => o.idOrdem))
  return montarKanban({
    operacoes,
    apontamentos,
    emAndamento: andamento.listar(),
    pedidosPorOrdem,
    pedidosOcultos: pedidosOcultos.codigos(),
  })
}

// Varias telas e o polling de 30s de cada navegador pedem o mesmo quadro: recalcular
// milhares de operacoes a cada chamada e trabalho jogado fora. Reaproveita o resultado por
// poucos segundos e junta chamadas simultaneas numa so; qualquer escrita (POST/PATCH/DELETE)
// invalida na hora, entao o card continua andando assim que o operador aponta.
const TTL_QUADRO_MS = 5_000
let quadroMemo = null // { em, promessa }
function invalidarQuadro() {
  quadroMemo = null
}
function montarQuadroAtual() {
  if (quadroMemo && Date.now() - quadroMemo.em < TTL_QUADRO_MS) return quadroMemo.promessa
  const promessa = calcularQuadro()
  const memo = { em: Date.now(), promessa }
  quadroMemo = memo
  promessa.catch(() => {
    if (quadroMemo === memo) quadroMemo = null
  })
  return promessa
}

/**
 * "Ja comecou?" pra uma operacao, segundo o quadro atual — reaproveita exatamente o mesmo
 * criterio que decide o que vai pra fila invisivel (ver server/kanban.js): quem esta em
 * filaAguardando e quem nunca teve nenhuma etapa tocada. Usado pra empurrar pro dia
 * seguinte os itens do Planejamento vencidos sem apontamento (ver planejamento.aplicarAtrasos).
 */
function estaIniciadoNoQuadro(quadro) {
  const idsNaFila = new Set((quadro.filaAguardando ?? []).map((c) => Number(c.idOperacaoOrdem)))
  return (idOperacaoOrdem) => !idsNaFila.has(Number(idOperacaoOrdem))
}

/**
 * A data de "quando os dados foram buscados de verdade no Nomus" — NAO "agora", que
 * mentiria sempre que o cache estivesse servindo um valor vencido (stale-while-revalidate,
 * ver server/nomus.js). Pega a mais ANTIGA das tres fontes: se uma delas estiver atrasada,
 * o quadro inteiro pode estar incompleto por causa dela.
 *
 * INCIDENTE (2026-08-07): faltava a lista de `/ordens` aqui (so tinha operacoes/apontamentos)
 * — ela ficou presa numa varredura velha por dias (mesmo padrao do incidente de
 * operacoes:todas em 2026-07-27, ver server/nomus.js) sem NENHUM sinal na tela: o rotulo
 * dizia "atualizado agora" enquanto ordens novas (idOrdem alto) apareciam sem pedido/produto/
 * valor, porque ainda nao tinham entrado na ultima varredura bem-sucedida.
 */
function dataDeAtualizacaoDoQuadro() {
  const datas = [ultimaAtualizacao('operacoes:todas'), ultimaAtualizacao('apontamentos'), ultimaAtualizacaoOrdens()].filter(
    Boolean,
  )
  return datas.length ? new Date(Math.min(...datas.map((d) => d.getTime()))) : new Date()
}

app.get(
  '/api/kanban',
  asyncRoute(async (req, res) => {
    const completo = await montarQuadroAtual()
    const quadro = req.query.etapas === '1' ? completo : semRoteiro(completo)
    res.json({ ...quadro, atualizadoEm: dataDeAtualizacaoDoQuadro().toISOString() })
  }),
)


/**
 * Forca uma atualizacao nova no Nomus AGORA em vez de esperar o proximo ciclo de fundo
 * (ate REFRESH_FUNDO_INTERVALO_MS + CACHE_TTL_MS, ver config.js) — pro botao "Atualizar" do
 * Acompanhamento, quando uma ordem nova nao apareceu ainda. So MARCA como vencidas as
 * chaves do quadro (operacoes/apontamentos/ordens); nao apaga nem espera a varredura
 * terminar — devolve o quadro atual na hora e atualiza em segundo plano (ver
 * nomus.forcarAtualizacao). Apagar o cache e esperar de verdade travaria essa chamada por
 * minutos sob throttle do Nomus, o mesmo padrao do INCIDENTE 2026-07-27 em server/nomus.js.
 */
app.post(
  '/api/kanban/atualizar',
  asyncRoute(async (_req, res) => {
    forcarAtualizacao(['operacoes:todas', 'apontamentos'])
    forcarOrdensRecentes()
    invalidarQuadro()
    const quadro = semRoteiro(await montarQuadroAtual())
    res.json({ ...quadro, atualizadoEm: dataDeAtualizacaoDoQuadro().toISOString() })
  }),
)

// Relatorio de producao por centro de trabalho (Corte, Pintura...) num periodo — historico
// ja apontado, diferente do /api/kanban (que mostra o que falta fazer agora). Ver
// server/relatorioProducao.js.
async function buscarRelatorioProducao(inicio, fim) {
  if (!REGEX_DATA.test(inicio ?? '') || !REGEX_DATA.test(fim ?? '')) {
    throw new AppError('inicio e fim devem estar no formato AAAA-MM-DD.', 400)
  }
  const [operacoes, apontamentos, funcionarios, pedidosPorOrdem] = await Promise.all([
    nomus.todasOperacoes(),
    nomus.apontamentos(),
    nomus.funcionarios(),
    mapaPedidosPorOrdem(),
  ])
  const relatorio = montarRelatorioProducao({ operacoes, apontamentos, funcionarios, pedidosPorOrdem, inicio, fim })
  pedirTextoDasOrdens(relatorio.detalhado.map((d) => d.idOrdem).filter((id) => id != null))
  return somarLancamentosManuais(relatorio, inicio, fim)
}

app.get(
  '/api/relatorio-producao',
  asyncRoute(async (req, res) => {
    const relatorio = await buscarRelatorioProducao(req.query.inicio, req.query.fim)
    res.json({ ...relatorio, atualizadoEm: dataDeAtualizacaoDoQuadro().toISOString() })
  }),
)

// PDF pra baixar direto (nao e window.print() — um arquivo de verdade, ver
// server/relatorioProducaoPdf.js). `rotulo` vem do cliente, que ja calculou o texto exibido
// na tela (ver client/src/producaoCampos.js) — evita duplicar a formatacao de periodo aqui.
app.get(
  '/api/relatorio-producao/pdf',
  asyncRoute(async (req, res) => {
    const { inicio, fim, rotulo } = req.query
    const relatorio = await buscarRelatorioProducao(inicio, fim)
    const listaPausas = paradas.listar({ inicio, fim })

    const doc = new PDFDocument({ margin: 40, size: 'A4', bufferPages: true })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="relatorio-producao-${inicio}-a-${fim}.pdf"`)
    doc.pipe(res)
    gerarPdfRelatorioProducao(doc, {
      periodoRotulo: rotulo || `${inicio} a ${fim}`,
      porCentro: relatorio.porCentro,
      detalhado: relatorio.detalhado,
      lancamentosManuais: relatorio.lancamentosManuais,
      pausas: { lista: listaPausas, resumo: resumirParadas(listaPausas) },
      geradoEm: new Date().toLocaleString('pt-BR'),
    })
    doc.end()
  }),
)

// Pedidos escondidos do kanban a pedido do usuario (ver server/pedidosOcultos.js) — reversivel,
// nao mexe no Nomus. `codigo` e o numero normalizado (ex.: "PD 01038" -> "1038").
app.get(
  '/api/pedidos-ocultos',
  asyncRoute(async (_req, res) => {
    res.json(pedidosOcultos.listar())
  }),
)

app.post(
  '/api/pedidos-ocultos',
  asyncRoute(async (req, res) => {
    const { pedido } = req.body ?? {}
    if (!pedido) throw new AppError('pedido e obrigatorio.', 400)
    const registro = pedidosOcultos.ocultar(pedido)
    if (!registro) throw new AppError('pedido invalido.', 400)
    res.status(201).json(registro)
  }),
)

app.delete(
  '/api/pedidos-ocultos/:codigo',
  asyncRoute(async (req, res) => {
    if (!pedidosOcultos.mostrar(req.params.codigo)) {
      throw new AppError('Pedido oculto nao encontrado.', 404)
    }
    res.status(204).end()
  }),
)

// Preenchimento automatico de cliente/metragem/valor no lancamento de Entregas (ver
// TelaEntregas.jsx) a partir do que ja esta resolvido do Nomus (ver server/pedidos.js,
// buscarPedidoPorCodigo) — o motorista so digita o numero do pedido.
app.get(
  '/api/pedidos/buscar',
  asyncRoute(async (req, res) => {
    const { codigo } = req.query
    if (!codigo) throw new AppError('codigo e obrigatorio.', 400)
    const info = await buscarPedidoPorCodigo(codigo)
    if (!info) throw new AppError('Pedido nao encontrado (ou ainda nao resolvido).', 404)
    res.json(info)
  }),
)

// --- RNC (nao conformidade, formulario FQ-001) ---------------------------------------------
// O operador abre (cracha + o que aconteceu + foto); a Qualidade trata. Ver server/rnc.js.
const { rnc } = formularioRnc

app.get(
  '/api/rnc/opcoes',
  asyncRoute(async (_req, res) => {
    const { SETORES, SETORES_ORIGEM, TIPOS_PROBLEMA, UNIDADES, ORIGENS, GRAVIDADES, DISPOSICOES, ISHIKAWA, STATUS, MAX_FOTOS } = formularioRnc
    res.json({ setores: SETORES, setoresOrigem: SETORES_ORIGEM, tiposProblema: TIPOS_PROBLEMA, unidades: UNIDADES, origens: ORIGENS, gravidades: GRAVIDADES, disposicoes: DISPOSICOES, ishikawa: ISHIKAWA, status: STATUS, maxFotos: MAX_FOTOS })
  }),
)

/** O que a etiqueta da OS identifica: nome da ordem, pedido, produto e cliente. */
async function dadosDaOrdemParaRnc(codigo) {
  const alvo = String(codigo ?? '').trim().replace(/^0+/, '')
  const operacoes = await nomus.todasOperacoes()
  const daOrdem = operacoes.filter((o) => String(o.idOrdem) === alvo)
  if (!alvo || daOrdem.length === 0) throw new AppError(`Ordem ${codigo} não encontrada. Confira se a etiqueta foi lida por inteiro.`, 404, 'ORDEM_NAO_ENCONTRADA')
  const idOrdem = daOrdem[0].idOrdem
  const info = (await mapaPedidosPorOrdem([idOrdem])).get(Number(idOrdem))
  return {
    codigo: String(idOrdem),
    nomeOrdem: daOrdem[0].nomeOrdem ?? null,
    pedido: info?.pedido ?? null,
    produto: info?.produto ?? null,
    codigoProduto: info?.codigoProduto ?? null,
    cliente: info?.cliente ?? null,
  }
}

/**
 * Pedido digitado na abertura da RNC: busca direto no Nomus (vale tambem para pedido sem OS,
 * como revenda ou reclamacao depois da entrega) e traz cliente, cidade e os itens do pedido.
 */
async function dadosDoPedidoParaRnc(numero) {
  const digitos = String(numero ?? '').replace(/\D/g, '').replace(/^0+/, '')
  if (!digitos) throw new AppError('Informe o número do pedido.', 400)
  const codigo = `PD ${digitos.padStart(5, '0')}`
  const pedido = (await nomus.consultaSemCache('/pedidos', { query: `codigoPedido=="${codigo}"`, pagina: 1 }))[0]
  if (!pedido) throw new AppError(`Pedido ${codigo} não encontrado no Nomus. Confira o número.`, 404, 'PEDIDO_NAO_ENCONTRADO')
  const cliente = pedido.idPessoaCliente != null ? await nomus.porId('/pessoas', pedido.idPessoaCliente, { maxTentativas: 3 }).catch(() => null) : null
  const itens = []
  for (const it of pedido.itensPedido ?? []) {
    if (it.idProduto == null) continue
    const produto = await nomus.produtoPorId(it.idProduto).catch(() => null)
    itens.push({
      item: String(it.item ?? ''),
      idProduto: it.idProduto,
      descricao: String(produto?.descricao ?? produto?.nome ?? `Produto ${it.idProduto}`).replace(/\s+/g, ' ').trim(),
      quantidade: it.quantidade ?? null,
      unidade: produto?.siglaUnidadeMedida ?? null,
      medidas: String(it.informacoesAdicionaisProduto ?? '').replace(/\s+/g, ' ').trim() || null,
    })
  }
  return {
    codigo,
    cliente: cliente?.nome ?? null,
    cidade: [cliente?.municipio, cliente?.uf].filter(Boolean).join(' - ') || null,
    itens,
  }
}

app.get(
  '/api/rnc/pedido/:numero',
  asyncRoute(async (req, res) => res.json(await dadosDoPedidoParaRnc(req.params.numero))),
)

app.get(
  '/api/rnc',
  asyncRoute(async (_req, res) => res.json(rnc.listar())),
)

app.post(
  '/api/rnc',
  asyncRoute(async (req, res) => {
    const { matricula, codigoPedido, itemPedido, setorDeteccao, setorOrigem, tipoProblema, quantidade, unidade, descricao, produto } = req.body ?? {}
    const funcionario = await resolverFuncionarioPorMatricula(matricula)
    let pedido = null
    if (String(codigoPedido ?? '').trim()) {
      pedido = await dadosDoPedidoParaRnc(codigoPedido)
      // Item que o operador tocou; com um item so, e ele.
      pedido.item = pedido.itens.find((i) => i.item === String(itemPedido ?? '')) ?? (pedido.itens.length === 1 ? pedido.itens[0] : null)
    }
    res.status(201).json(
      rnc.abrir({
        colaborador: { id: funcionario.id, nome: funcionario.nome, matricula: funcionario.matricula },
        pedido,
        setorDeteccao,
        setorOrigem,
        tipoProblema,
        quantidade,
        unidade,
        descricao,
        produto,
      }),
    )
  }),
)

app.get(
  '/api/rnc/:id',
  asyncRoute(async (req, res) => res.json(rnc.obter(req.params.id))),
)

app.put(
  '/api/rnc/:id',
  asyncRoute(async (req, res) => res.json(rnc.atualizar(req.params.id, req.body ?? {}))),
)

app.post(
  '/api/rnc/:id/encerrar',
  asyncRoute(async (req, res) => res.json(rnc.encerrar(req.params.id, req.body ?? {}))),
)

app.post(
  '/api/rnc/:id/cancelar',
  asyncRoute(async (req, res) => res.json(rnc.cancelar(req.params.id, req.body ?? {}))),
)

// A foto vem como corpo binario (ja reduzida no navegador), por isso um parser proprio.
app.post(
  '/api/rnc/:id/fotos',
  express.raw({ type: ['image/jpeg', 'image/png'], limit: '8mb' }),
  asyncRoute(async (req, res) => res.status(201).json(rnc.salvarFoto(req.params.id, Buffer.isBuffer(req.body) ? req.body : null))),
)

app.get(
  '/api/rnc/:id/fotos/:arquivo',
  asyncRoute(async (req, res) => res.sendFile(rnc.caminhoDaFoto(req.params.id, req.params.arquivo))),
)

app.get(
  '/api/rnc/:id/pdf',
  asyncRoute(async (req, res) => {
    const registro = rnc.obter(req.params.id)
    const doc = new PDFDocument({ margin: 34, size: 'A4', bufferPages: true })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="${registro.numero.replace('/', '-')}.pdf"`)
    doc.pipe(res)
    gerarPdfRnc(doc, registro, { caminhoDaFoto: (f) => rnc.caminhoDaFoto(registro.id, f) })
    doc.end()
  }),
)

// --- Placas de EPS ------------------------------------------------------------------------
// Producao de estoque, sem OS e sem Nomus (ver server/eps.js). O colaborador e o do cracha
// (matricula resolvida no cadastro de funcionarios do Nomus, igual ao Apontamento).
app.get(
  '/api/eps/tipos',
  asyncRoute(async (_req, res) => res.json(eps.tipos())),
)

app.get(
  '/api/eps',
  asyncRoute(async (req, res) => {
    const lancamentos = eps.listar({ inicio: req.query.inicio, fim: req.query.fim })
    res.json({ lancamentos, resumo: resumirEps(lancamentos) })
  }),
)

app.post(
  '/api/eps',
  asyncRoute(async (req, res) => {
    const { matricula, tipo, blocos, metros, observacao, data, confirmarExcesso } = req.body ?? {}
    const funcionario = await resolverFuncionarioPorMatricula(matricula)
    const registro = eps.lancar({
      tipo,
      blocos,
      metros,
      observacao,
      data,
      confirmarExcesso: confirmarExcesso === true,
      colaborador: { id: funcionario.id, nome: funcionario.nome, matricula: funcionario.matricula },
    })
    // Estoque: baixa os blocos e da entrada nas placas. O lancamento de EPS ja valeu: se isto
    // falhar, so avisa no log (o almoxarife ajusta pela contagem).
    try {
      almoxarifado.registrarProducaoEps({ ...registro, comprimentoM: tipoPorId(registro.tipo)?.comprimentoM })
    } catch (erro) {
      console.error('[almoxarifado] producao de EPS nao foi para o estoque:', erro.message)
    }
    res.status(201).json(registro)
  }),
)

app.delete(
  '/api/eps/:id',
  asyncRoute(async (req, res) => {
    const por = await quemCancelou(req.query.matricula)
    eps.cancelar(req.params.id, { por: por.nome ?? por.matricula })
    try {
      almoxarifado.estornarOrigem(`eps:${req.params.id}`, { por })
    } catch (erro) {
      console.error('[almoxarifado] nao estornei o EPS cancelado:', erro.message)
    }
    res.status(204).end()
  }),
)

// --- Almoxarifado -------------------------------------------------------------------------
// Estoque proprio do app (ver server/almoxarifado.js), operado so pelo responsavel. A senha
// e conferida AQUI no servidor (nao so na tela): sem ela, nenhuma rota /api/almox responde.
// Defina ALMOX_SENHA no ambiente; sem ela vale a senha padrao abaixo (troque no deploy).
const SENHA_ALMOX_PADRAO = 'Almox@gferro'
const SENHA_ALMOX = limparSenha(process.env.ALMOX_SENHA) || SENHA_ALMOX_PADRAO
if (SENHA_ALMOX === SENHA_ALMOX_PADRAO) console.warn('[almoxarifado] ALMOX_SENHA nao definida: usando a senha padrao. Defina no ambiente do servidor.')
// So o tamanho, nunca a senha: ajuda a ver no log se o painel cortou ou alterou o valor.
else console.log(`[almoxarifado] senha lida de ALMOX_SENHA (${SENHA_ALMOX.length} caracteres)`)

function senhaAlmoxConfere(tentativa) {
  const a = crypto.createHash('sha256').update(limparSenha(tentativa)).digest()
  const b = crypto.createHash('sha256').update(SENHA_ALMOX).digest()
  return crypto.timingSafeEqual(a, b)
}

// Freio contra tentativa e erro: depois de 5 senhas erradas seguidas, espera 1 minuto.
let errosSenhaAlmox = { quantos: 0, ate: 0 }

app.post(
  '/api/almox/login',
  asyncRoute(async (req, res) => {
    if (Date.now() < errosSenhaAlmox.ate) throw new AppError('Muitas tentativas. Espere 1 minuto e tente de novo.', 429, 'ALMOX_BLOQUEADO')
    if (!senhaAlmoxConfere(req.body?.senha)) {
      errosSenhaAlmox.quantos += 1
      if (errosSenhaAlmox.quantos >= 5) errosSenhaAlmox = { quantos: 0, ate: Date.now() + 60_000 }
      throw new AppError('Senha do almoxarifado incorreta.', 401, 'ALMOX_SENHA_ERRADA')
    }
    errosSenhaAlmox = { quantos: 0, ate: 0 }
    if (!String(req.body?.nome ?? '').trim()) throw new AppError('Informe seu nome.', 400)
    res.status(204).end()
  }),
)

app.use('/api/almox', (req, _res, next) => {
  // Vem codificada: cabecalho HTTP nao leva acento nem outros caracteres fora do ASCII.
  let senha = req.get('X-Almox-Senha') ?? ''
  try {
    senha = decodeURIComponent(senha)
  } catch {
    // valor cru com % solto: compara como veio
  }
  if (!senhaAlmoxConfere(senha)) {
    return next(new AppError('Acesso restrito ao responsável pelo almoxarifado.', 401, 'ALMOX_SEM_ACESSO'))
  }
  try {
    req.almoxResponsavel = decodeURIComponent(req.get('X-Almox-Responsavel') ?? '').trim().slice(0, 120) || null
  } catch {
    req.almoxResponsavel = null
  }
  next()
})

app.get(
  '/api/almox/itens',
  asyncRoute(async (req, res) => res.json({ categorias: almoxarifado.categorias(), itens: almoxarifado.listarItens({ todos: req.query.todos === '1' }) })),
)

app.get(
  '/api/almox/item/:codigo',
  asyncRoute(async (req, res) => res.json(almoxarifado.porCodigo(req.params.codigo))),
)

app.post(
  '/api/almox/itens',
  asyncRoute(async (req, res) => res.status(201).json(almoxarifado.criarItem(req.body ?? {}))),
)

app.put(
  '/api/almox/itens/:id',
  asyncRoute(async (req, res) => res.json(almoxarifado.atualizarItem(req.params.id, req.body ?? {}))),
)

/** Quem fez o movimento: o cracha (operador) ou o nome digitado pelo almoxarife. */
async function quemMovimenta({ matricula, responsavel }, exigeCracha) {
  if (exigeCracha || String(matricula ?? '').trim()) {
    const f = await resolverFuncionarioPorMatricula(matricula)
    return { id: f.id, nome: f.nome, matricula: f.matricula }
  }
  const nome = String(responsavel ?? '').trim().slice(0, 120)
  return nome ? { id: null, nome, matricula: null } : null
}

app.post(
  '/api/almox/movimentos',
  asyncRoute(async (req, res) => {
    const corpo = req.body ?? {}
    const doOperador = corpo.tipo === 'RETIRADA' || corpo.tipo === 'DEVOLUCAO'
    const colaborador = await quemMovimenta(corpo, doOperador)
    const codigoOrdem = String(corpo.codigoOrdem ?? '').trim()
    const ordem = codigoOrdem ? await dadosDaOrdemParaRnc(codigoOrdem) : null
    res.status(201).json(almoxarifado.movimentar({ ...corpo, colaborador, ordem, confirmarExcesso: corpo.confirmarExcesso === true, registradoPor: req.almoxResponsavel }))
  }),
)

app.post(
  '/api/almox/movimentos/:id/desfazer',
  asyncRoute(async (req, res) => {
    const { admin } = req.body ?? {}
    const por = await quemMovimenta(req.body ?? {}, false).catch(() => null)
    res.json(almoxarifado.desfazer(req.params.id, { por, admin: admin === true, registradoPor: req.almoxResponsavel }))
  }),
)

app.get(
  '/api/almox/movimentos',
  asyncRoute(async (req, res) => {
    const { itemId, inicio, fim } = req.query
    res.json(almoxarifado.listarMovimentos({ itemId, inicio, fim }))
  }),
)

app.post(
  '/api/almox/contagem',
  asyncRoute(async (req, res) => {
    const { contagens } = req.body ?? {}
    const responsavel = await quemMovimenta(req.body ?? {}, false)
    res.status(201).json(almoxarifado.contagem(contagens, { responsavel, registradoPor: req.almoxResponsavel }))
  }),
)

app.get(
  '/api/almox/alertas',
  asyncRoute(async (_req, res) => res.json(almoxarifado.alertas())),
)

/**
 * Previsao pela programacao: o material das OS agendadas no Planejamento (lista de materiais do
 * Nomus, ja escalada pela quantidade de cada OS) contra o saldo. Mostra o dia em que cada item
 * acaba se nada chegar. So entra item com codigo do Nomus; unidade diferente da do Nomus
 * (ex.: bobina x m²) precisa da conversao no cadastro. Guardado por 10 min (consulta o Nomus).
 */
let previsaoEmCache = null
async function calcularPrevisao(dias) {
  const p2 = (n) => String(n).padStart(2, '0')
  const chave = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
  const hoje = new Date()
  const ate = new Date(hoje.getTime() + dias * 86_400_000)
  const agendados = planejamento.listar().filter((i) => i.data >= chave(hoje) && i.data <= chave(ate))
  const comMateriais = await materiaisParaItens(agendados)

  const itens = almoxarifado.listarItens().filter((i) => i.codigoNomus)
  const porNomus = new Map(itens.map((i) => [String(i.codigoNomus).trim().toUpperCase(), i]))
  const necessidade = new Map()
  const semConversao = new Map()
  for (const ag of comMateriais) {
    for (const m of ag.materiais ?? []) {
      const item = porNomus.get(String(m.codigo ?? '').trim().toUpperCase())
      if (!item || !(m.quantidade > 0)) continue
      const mesmaUnidade = /^(UN|UNID|UNIDADE)$/i.test(String(m.unidadeMedida ?? '').trim())
      const conversao = item.conversaoNomus ?? (mesmaUnidade ? 1 : null)
      if (!conversao) {
        semConversao.set(item.id, { codigo: item.codigo, nome: item.nome, unidade: item.unidade, unidadeNomus: m.unidadeMedida })
        continue
      }
      if (!necessidade.has(item.id)) necessidade.set(item.id, { item, total: 0, ordens: [] })
      const n = necessidade.get(item.id)
      const q = m.quantidade / conversao
      n.total += q
      n.ordens.push({ nomeOrdem: ag.nomeOrdem, pedido: ag.pedido, data: ag.data, quantidade: Math.round(q * 100) / 100 })
    }
  }
  const lista = [...necessidade.values()].map(({ item, total, ordens }) => {
    ordens.sort((a, b) => a.data.localeCompare(b.data))
    let acumulado = 0
    const falta = ordens.find((o) => (acumulado += o.quantidade) > item.saldo)
    return {
      itemId: item.id,
      codigo: item.codigo,
      nome: item.nome,
      unidade: item.unidade,
      saldo: item.saldo,
      necessario: Math.round(total * 100) / 100,
      faltam: Math.max(0, Math.round((total - item.saldo) * 100) / 100),
      dataFalta: falta?.data ?? null,
      ordens,
    }
  })
  lista.sort((a, b) => (a.dataFalta ?? '9') .localeCompare(b.dataFalta ?? '9') || b.faltam - a.faltam)
  return { dias, agendados: agendados.length, itens: lista, semConversao: [...semConversao.values()], calculadoEm: new Date().toISOString() }
}

app.get(
  '/api/almox/previsao',
  asyncRoute(async (req, res) => {
    const dias = Math.min(60, Math.max(1, Number(req.query.dias) || 14))
    const valido = previsaoEmCache && previsaoEmCache.dias === dias && Date.now() - Date.parse(previsaoEmCache.calculadoEm) < 10 * 60_000
    if (!valido || req.query.atualizar === '1') previsaoEmCache = await calcularPrevisao(dias)
    res.json(previsaoEmCache)
  }),
)

app.get(
  '/api/almox/etiquetas.pdf',
  asyncRoute(async (req, res) => {
    const ids = String(req.query.ids ?? '').split(',').filter(Boolean)
    const itens = ids.length ? almoxarifado.itensPorId(ids) : almoxarifado.listarItens()
    if (itens.length === 0) throw new AppError('Escolha ao menos um item para a etiqueta.', 400)
    const doc = new PDFDocument({ size: 'A4', margin: 0 })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', 'inline; filename="etiquetas-almoxarifado.pdf"')
    doc.pipe(res)
    gerarPdfEtiquetas(doc, itens)
    doc.end()
  }),
)

// --- Entregas ----------------------------------------------------------------------------
// Cadastro de caminhoes/motoristas e lancamento de quais pedidos cada motorista entregou —
// so nosso, nunca vai pro Nomus (ver server/caminhoes.js, server/motoristas.js,
// server/entregas.js). Cada modulo ja valida e lanca AppError sozinho, entao as rotas aqui
// so repassam o corpo da requisicao.
app.get(
  '/api/caminhoes',
  asyncRoute(async (_req, res) => res.json(caminhoes.listar())),
)

app.post(
  '/api/caminhoes',
  asyncRoute(async (req, res) => res.status(201).json(caminhoes.criar(req.body ?? {}))),
)

app.patch(
  '/api/caminhoes/:id',
  asyncRoute(async (req, res) => res.json(caminhoes.atualizar(req.params.id, req.body ?? {}))),
)

app.get(
  '/api/motoristas',
  asyncRoute(async (_req, res) => res.json(motoristas.listar())),
)

app.post(
  '/api/motoristas',
  asyncRoute(async (req, res) => res.status(201).json(motoristas.criar(req.body ?? {}))),
)

app.patch(
  '/api/motoristas/:id',
  asyncRoute(async (req, res) => res.json(motoristas.atualizar(req.params.id, req.body ?? {}))),
)

app.get(
  '/api/entregas',
  asyncRoute(async (_req, res) => {
    const lista = entregas.listar()
    // Material do pedido (telha sanduiche, parafuso...): o que ja foi resolvido vai junto; o
    // resto e buscado no Nomus em segundo plano e aparece na proxima leitura (`materiais: null`).
    pedirMateriais(pedidosMaisRecentesPrimeiro(lista))
    res.json(
      lista.map((e) => {
        const m = materiaisConhecidos(e.pedido)
        return {
          ...e,
          materiais: m ? m.categorias : null,
          materialItens: m ? m.itens.map((i) => i.descricao) : null,
          materialAreas: m ? areasPorCategoria(m.itens) : null, // m² do pedido por tipo
        }
      }),
    )
  }),
)

app.post(
  '/api/entregas',
  asyncRoute(async (req, res) => res.status(201).json(entregas.lancar(req.body ?? {}))),
)

// Relatorio completo de entregas em PDF (por loja + resumo por motorista, ver
// server/relatorioEntregas.js). Demora (uma consulta ao Nomus por pedido), entao roda em
// segundo plano: POST inicia e devolve o id, GET acompanha, GET /pdf baixa quando pronto.
app.post(
  '/api/entregas/relatorio-completo',
  asyncRoute(async (req, res) => {
    const { inicio, fim, rotulo, tipo } = req.body ?? {}
    if (!REGEX_DATA.test(inicio ?? '') || !REGEX_DATA.test(fim ?? '')) {
      throw new AppError('inicio e fim devem estar no formato AAAA-MM-DD.', 400)
    }
    res.status(202).json({
      id: iniciarRelatorio({ inicio, fim, rotulo: typeof rotulo === 'string' ? rotulo.slice(0, 80) : undefined, tipo: tipo === 'prazo' ? 'prazo' : 'completo' }),
    })
  }),
)

app.get(
  '/api/entregas/relatorio-completo/:id',
  asyncRoute(async (req, res) => {
    const t = obterTrabalho(req.params.id)
    if (!t) throw new AppError('Relatorio nao encontrado (expira em 1 hora).', 404)
    res.json({ status: t.status, feitos: t.feitos, total: t.total, erro: t.erro })
  }),
)

app.get(
  '/api/entregas/relatorio-completo/:id/pdf',
  asyncRoute(async (req, res) => {
    const t = obterTrabalho(req.params.id)
    if (!t) throw new AppError('Relatorio nao encontrado (expira em 1 hora).', 404)
    if (t.status !== 'pronto') throw new AppError('O relatorio ainda esta sendo gerado.', 409)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${t.nomeArquivo}"`)
    res.send(t.pdf)
  }),
)

app.delete(
  '/api/entregas/:id',
  asyncRoute(async (req, res) => {
    if (!entregas.remover(req.params.id)) throw new AppError('Lancamento de entrega nao encontrado.', 404)
    res.status(204).end()
  }),
)

// --- Planejamento (PCP) ----------------------------------------------------------------
// So nosso, nunca vai pro Nomus — ver server/planejamento.js.
// Cada item volta com `materiais` (materia-prima explodida da lista de materiais do Nomus,
// ja escalada pela quantidade planejada — ver server/materiais.js) SEMPRE recalculado na
// hora, nunca persistido: assim mover um card de dia (troca so a `data`) refaz a soma do
// dia novo automaticamente, sem guardar um numero que possa ficar desatualizado.
app.get(
  '/api/planejamento',
  asyncRoute(async (_req, res) => {
    // Antes de listar, empurra pro proximo dia util (e marca atrasado) quem passou do dia
    // programado sem nenhum apontamento — ver server/planejamento.js, aplicarAtrasos.
    const quadro = await montarQuadroAtual()
    planejamento.aplicarAtrasos(estaIniciadoNoQuadro(quadro))
    res.json(await materiaisParaItens(planejamento.listar()))
  }),
)

/**
 * Explosao de material SOB DEMANDA pra um unico produto/quantidade — usado pelo modal de
 * detalhes de um card (ver client/src/components/ModalDetalheCard.jsx) quando o card vem do
 * kanban/fila (nao tem `materiais` pronto: so os itens de /api/planejamento passam por
 * materiaisParaItens hoje). Mesma funcao, so que com um item so em vez da lista do dia.
 */
app.post(
  '/api/materiais',
  asyncRoute(async (req, res) => {
    const { idProduto, quantidade } = req.body ?? {}
    if (idProduto == null) throw new AppError('idProduto e obrigatorio.', 400)
    const [comMateriais] = await materiaisParaItens([{ idProduto, quantidade }])
    res.json({ materiais: comMateriais.materiais })
  }),
)

app.post(
  '/api/planejamento',
  asyncRoute(async (req, res) => {
    const {
      idOrdem,
      idOperacaoOrdem,
      nomeOrdem,
      pedido,
      idPedido,
      idProduto,
      produto,
      codigoProduto,
      quantidade,
      unidadeMedida,
      valorTotal,
      data,
    } = req.body ?? {}
    if (idOrdem == null || idOperacaoOrdem == null || !nomeOrdem) {
      throw new AppError('idOrdem, idOperacaoOrdem e nomeOrdem sao obrigatorios.', 400)
    }
    if (!REGEX_DATA.test(data ?? '')) {
      throw new AppError('data precisa estar no formato AAAA-MM-DD.', 400)
    }
    const registro = planejamento.agendar({
      idOrdem,
      idOperacaoOrdem,
      nomeOrdem,
      pedido,
      idPedido,
      idProduto,
      produto,
      codigoProduto,
      quantidade,
      unidadeMedida,
      valorTotal,
      data,
    })
    const [comMateriais] = await materiaisParaItens([registro])
    res.status(201).json(comMateriais)
  }),
)

app.patch(
  '/api/planejamento/:id',
  asyncRoute(async (req, res) => {
    const { data } = req.body ?? {}
    if (!REGEX_DATA.test(data ?? '')) {
      throw new AppError('data precisa estar no formato AAAA-MM-DD.', 400)
    }
    const registro = planejamento.mover(req.params.id, data)
    if (!registro) throw new AppError('Item de planejamento nao encontrado.', 404)
    const [comMateriais] = await materiaisParaItens([registro])
    res.json(comMateriais)
  }),
)

app.delete(
  '/api/planejamento/:id',
  asyncRoute(async (req, res) => {
    if (!planejamento.remover(req.params.id)) {
      throw new AppError('Item de planejamento nao encontrado.', 404)
    }
    res.status(204).end()
  }),
)

// Sugestao de planejamento por IA (ver server/ia.js) — le um objetivo em texto livre e
// devolve QUAIS ordens do backlog agendar em quais dias, mas nunca agenda nada sozinha: o
// cliente mostra a sugestao num modal e o usuario decide o que aplicar de verdade via
// POST /api/planejamento normal, um por um.
app.post(
  '/api/planejamento/sugestao',
  asyncRoute(async (req, res) => {
    const { objetivo, dataInicio, dataFim } = req.body ?? {}
    if (!objetivo || !objetivo.trim()) {
      throw new AppError('Descreva o objetivo do planejamento antes de gerar a sugestao.', 400)
    }
    if (!REGEX_DATA.test(dataInicio ?? '') || !REGEX_DATA.test(dataFim ?? '')) {
      throw new AppError('Escolha o período (de/até) antes de gerar a sugestão.', 400)
    }
    if (dataInicio > dataFim) {
      throw new AppError('A data "de" precisa ser antes (ou igual a) da data "até".', 400)
    }

    const quadro = await montarQuadroAtual()
    const idsPlanejados = new Set(planejamento.listar().map((i) => Number(i.idOperacaoOrdem)))
    // So ordens que ainda nao entraram em nenhum planejamento e cujo valor do pedido ja
    // resolveu (ver pedidos.js) — sem valor, a IA nao tem como mirar num alvo de faturamento.
    const backlog = (quadro.filaAguardando ?? []).filter(
      (c) => !idsPlanejados.has(Number(c.idOperacaoOrdem)) && c.valorTotal != null,
    )
    if (backlog.length === 0) {
      throw new AppError(
        'Nenhuma ordem em espera com valor de pedido já resolvido pra sugerir agora. Clique em "Atualizar" e tente de novo em alguns minutos.',
        409,
      )
    }

    const sugestao = await sugerirPlanejamento({ objetivo, dataInicio, dataFim, backlog })
    res.json(sugestao)
  }),
)

app.get('/api/saude', (_req, res) => res.json({ ok: true }))

// Por que cada OS do quadro esta sem pedido (ver situacaoDaOrdem em server/ordens.js).
app.get(
  '/api/diagnostico/vinculos',
  asyncRoute(async (_req, res) => {
    const quadro = await montarQuadroAtual()
    const cards = [...quadro.colunas.flatMap((c) => c.cards), ...(quadro.filaAguardando ?? []), ...(quadro.concluidos ?? [])]
    const semPedido = cards.filter((c) => !c.pedido)
    const porMotivo = {}
    for (const c of semPedido) {
      const motivo = c.idPedido != null ? 'pedido-nao-resolvido' : situacaoDaOrdem(Number(c.idOrdem))
      ;(porMotivo[motivo] ??= []).push(c.nomeOrdem)
    }
    res.json({
      cardsNoQuadro: cards.length,
      semPedido: semPedido.length,
      resumo: Object.fromEntries(Object.entries(porMotivo).map(([m, l]) => [m, l.length])),
      porMotivo,
      idsRecusadosPeloNomus: idsRecusadosPeloNomus(),
    })
  }),
)

// --- Front-end buildado ---------------------------------------------------------------
const dist = path.join(__dirname, '..', 'dist')
app.use(express.static(dist))
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next()
  res.sendFile(path.join(dist, 'index.html'), (erro) => {
    if (erro) res.status(503).send('Front-end nao foi buildado ainda. Rode: npm run build')
  })
})

// eslint-disable-next-line no-unused-vars -- o Express so reconhece handler de erro com 4 args
app.use((erro, _req, res, _next) => {
  const status = erro.status ?? 500
  if (status >= 500) console.error('[erro]', erro)
  else console.warn('[aviso]', erro.message)

  const corpo = { mensagem: erro.message ?? 'Erro inesperado.' }
  if (erro.codigo) corpo.codigo = erro.codigo
  if (erro instanceof NomusError && erro.retryAfterMs) corpo.retryAfterMs = erro.retryAfterMs
  // Vai junto com ATIVIDADE_INDEFINIDA: e o que a tela usa pra montar o seletor de
  // atividade em vez de deixar o operador travado.
  if (erro.idRecurso) corpo.idRecurso = erro.idRecurso
  res.status(status).json(corpo)
})

app.listen(config.porta, () => {
  console.log(`GFERRO — Apontamento de Producao em http://localhost:${config.porta}`)
  console.log(`Nomus: ${config.baseUrl} | matricula do terminal: ${config.matricula}`)
})

/**
 * Um so timer pra tudo (operacoes, apontamentos, ordens/pedidos), rodando SEQUENCIAL, nao em
 * paralelo — mesmo motivo do comentario em montarQuadroAtual acima: dois timers
 * independentes na mesma cadencia (ver INCIDENTE abaixo) disparam quase no mesmo instante a
 * cada ciclo, somando (nao intercalando) a taxa de requisicoes ao Nomus.
 *
 * INCIDENTE (2026-08-07): iniciarRefreshDeFundo() (operacoes+apontamentos) e
 * iniciarRefreshDeFundoPedidos() (ordens+pedidos) foram chamadas como DOIS setInterval
 * separados, ambos com o mesmo REFRESH_FUNDO_INTERVALO_MS e iniciados um logo apos o outro
 * no boot — na pratica, disparam juntos a cada ciclo. Isso dobrou a carga simultanea sobre
 * a mesma cota do Nomus (cada ciclo virou operacoes+apontamentos+ordens+ate 20 pedidos de
 * uma vez, em vez de intercalado com o polling de 30s do navegador) e gerou uma avalanche de
 * 429 sustentada: nada terminava de resolver entre um ciclo e o proximo, entao o Acompanhamento
 * passou a mostrar so a OS (pedido/valorTotal/dataPedido dependem do pedido resolvido, que
 * nunca conseguia terminar — ver server/pedidos.js). Um timer so, sequencial, evita isso.
 */
function iniciarAtualizacaoDeFundo() {
  const id = setInterval(async () => {
    const operacoes = await nomus.todasOperacoes().catch(() => [])
    await nomus.apontamentos().catch(() => {})
    await mapaPedidosPorOrdem(operacoes.map((o) => o.idOrdem)).catch(() => {})
  }, config.refreshFundoIntervaloMs)
  id.unref?.()
  return id
}

iniciarAtualizacaoDeFundo()

// Material dos pedidos JA entregues: resolve tudo em segundo plano logo na subida, sem esperar
// alguem abrir a tela de Entregas (depois de resolvido, fica em dados/cache-materiais-pedido.json).
pedirMateriais(pedidosMaisRecentesPrimeiro(entregas.listar()))
