import { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { agoraLocalISO } from '../tempo.js'
import ModalCancelarApontamento from './ModalCancelarApontamento.jsx'

const IconeBarcode = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path d="M3 5v14M6.5 5v14M10 5v10M13.5 5v14M17 5v10M20.5 5v14" strokeLinecap="round" />
  </svg>
)

const IconeProcesso = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <rect x="8.5" y="2.5" width="7" height="6" rx="1.5" />
    <rect x="2" y="15.5" width="7" height="6" rx="1.5" />
    <rect x="15" y="15.5" width="7" height="6" rx="1.5" />
    <path d="M12 8.5v3.5M5.5 15.5V12h13v3.5" strokeLinecap="round" />
  </svg>
)

const IconeMatricula = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <rect x="3" y="4.5" width="18" height="15" rx="2" />
    <circle cx="9" cy="11" r="2.25" />
    <path d="M5.5 16.5c.6-2 2-3 3.5-3s2.9 1 3.5 3" strokeLinecap="round" />
    <path d="M14.5 9.5h4M14.5 13h4" strokeLinecap="round" />
  </svg>
)

/**
 * Um campo por etiqueta, como no leitor fisico: le a ordem, o foco pula pro processo,
 * le o processo e o operador escolhe Iniciar ou Finalizar. Nao ha submit implicito — o
 * Enter e tratado na mao, pra leitura nunca depender do numero de campos do form.
 */
export default function TelaLeitura({ onMudouAndamento, adminLiberado = false, onPedirSenhaCancelamento }) {
  // Cada operador bipa o proprio cracha antes de iniciar — e essa matricula (nao mais uma
  // fixa no .env do servidor, ver server/index.js resolverFuncionarioPorMatricula) que
  // assina o apontamento. NAO limpa em limpar() de proposito: um operador que aponta varias
  // ordens seguidas so bipa o cracha uma vez, igual um leitor fisico de cartao continuaria
  // "logado" ate outra pessoa bipar o dela por cima.
  const [matricula, setMatricula] = useState('')
  const [ordem, setOrdem] = useState('')
  const [processo, setProcesso] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState(null) // { tipo: 'ok'|'erro', texto }
  const [pedindo, setPedindo] = useState(null) // { campo, rotulo, valor } quando a atividade exige
  const [escolhendoAtividade, setEscolhendoAtividade] = useState(null) // { atividades, extras }
  const [escolhendoMotivo, setEscolhendoMotivo] = useState(null) // { motivos } ao pausar
  const [cancelando, setCancelando] = useState(false) // modal "Cancelar apontamento"

  const refMatricula = useRef(null)
  const refOrdem = useRef(null)
  const refProcesso = useRef(null)
  const refQuantidade = useRef(null)

  useEffect(() => {
    if (pedindo) refQuantidade.current?.focus()
    else (matricula.trim() ? refOrdem : refMatricula).current?.focus()
  }, [pedindo])

  function limpar() {
    setOrdem('')
    setProcesso('')
    setPedindo(null)
    setEscolhendoAtividade(null)
    setEscolhendoMotivo(null)
    ;(matricula.trim() ? refOrdem : refMatricula).current?.focus()
  }

  async function acionar(acao, extras = {}) {
    // So iniciar precisa do cracha: pausar/finalizar agem sobre um apontamento JA aberto,
    // que ja tem o funcionario que o iniciou (ver server/index.js) — bipar nao muda quem
    // assina um processo em andamento.
    if (acao === 'iniciar' && !matricula.trim()) {
      setAviso({ tipo: 'erro', texto: 'Leia o crachá (matrícula do colaborador) antes de iniciar.' })
      refMatricula.current?.focus()
      return
    }
    if (!ordem.trim() || !processo.trim()) {
      setAviso({ tipo: 'erro', texto: 'Leia a ordem de servico e a etapa do processo antes de continuar.' })
      ;(!ordem.trim() ? refOrdem : refProcesso).current?.focus()
      return
    }
    setOcupado(true)
    setAviso(null)
    try {
      const corpo = { codigoOrdem: ordem.trim(), codigoProcesso: processo.trim(), matricula: matricula.trim(), ...extras }

      if (acao === 'iniciar') {
        const r = await api.iniciar(corpo)
        setAviso({
          tipo: 'ok',
          texto: r.retomado
            ? `Retomado: ${r.nomeOrdem} · etapa ${r.operacao}`
            : `Iniciado: ${r.nomeOrdem} · etapa ${r.operacao} · ${r.nomeAtividade}`,
        })
      } else if (acao === 'pausar') {
        const r = await api.pausar(corpo)
        setAviso({
          tipo: 'ok',
          texto: `Parado: ${r.nomeOrdem} · etapa ${r.operacao} · ${r.paradaAtual.nomeAtividade}. Use Iniciar para retomar.`,
        })
      } else {
        const r = await api.finalizar(corpo)
        const n = r.apontamentos.length
        setAviso({
          tipo: 'ok',
          texto:
            `Finalizado e gravado no Nomus: ${r.registro.nomeOrdem} · etapa ${r.registro.operacao}` +
            (n > 1 ? ` (${n} apontamentos: produção e paradas)` : ''),
        })
      }
      limpar()
      onMudouAndamento?.()
    } catch (erro) {
      // O recurso tem varias atividades e o .env nao fixou nenhuma. Perguntar aqui e a
      // unica saida: o operador no chao de fabrica nao tem como editar o .env do servidor.
      if (erro.codigo === 'ATIVIDADE_INDEFINIDA' && erro.idRecurso) {
        try {
          const atividades = await api.atividades(erro.idRecurso)
          setEscolhendoAtividade({ atividades, extras })
          setAviso(null)
        } catch (e) {
          setAviso({ tipo: 'erro', texto: `${erro.message} (falha ao listar as atividades: ${e.message})` })
        }
        return
      }

      // A atividade exige um dado que a tela de leitura nao pede por padrao: pergunta agora
      // em vez de recusar o apontamento e perder o tempo ja cronometrado.
      if (
        erro.codigo === 'QUANTIDADE_OBRIGATORIA' ||
        erro.codigo === 'PERCENTUAL_OBRIGATORIO' ||
        erro.codigo === 'QUANTIDADE_ACIMA_DA_ORDEM'
      ) {
        const quantidade = erro.codigo !== 'PERCENTUAL_OBRIGATORIO'
        // Passou da quantidade da ordem: o processo continua aberto no servidor, entao reabre
        // o campo com o motivo e o operador so corrige o numero (mesmo instante final).
        setPedindo({
          campo: quantidade ? 'quantidade' : 'percentualProdutoAndamento',
          rotulo: quantidade ? 'Quantidade produzida' : '% concluido',
          valor: '',
          extras,
          erro: erro.codigo === 'QUANTIDADE_ACIMA_DA_ORDEM' ? erro.message : null,
        })
        setAviso(null)
      } else {
        setAviso({ tipo: 'erro', texto: erro.message })
      }
    } finally {
      setOcupado(false)
    }
  }

  /**
   * Pausar precisa saber QUAL processo esta rodando pra listar os motivos do recurso dele —
   * por isso resolve as etiquetas antes de abrir o modal.
   */
  async function abrirPausa() {
    if (!ordem.trim() || !processo.trim()) {
      setAviso({ tipo: 'erro', texto: 'Leia a ordem de servico e a etapa do processo antes de continuar.' })
      ;(!ordem.trim() ? refOrdem : refProcesso).current?.focus()
      return
    }
    setOcupado(true)
    setAviso(null)
    try {
      const op = await api.resolverOperacao(ordem.trim(), processo.trim())
      const motivos = await api.motivosParada(op.idOperacaoOrdem)
      if (motivos.length === 0) {
        setAviso({
          tipo: 'erro',
          texto:
            'Nenhuma atividade de parada cadastrada neste recurso do Nomus. Cadastre as paradas (refeição, quebra de máquina...) como atividades do recurso.',
        })
        return
      }
      setEscolhendoMotivo({ motivos })
    } catch (erro) {
      setAviso({ tipo: 'erro', texto: erro.message })
    } finally {
      setOcupado(false)
    }
  }

  // Cancelar usa a mesma leitura dos outros botoes: ordem + etapa do processo a corrigir.
  function abrirCancelamento() {
    if (!ordem.trim() || !processo.trim()) {
      setAviso({ tipo: 'erro', texto: 'Leia a ordem de servico e a etapa do processo que deseja cancelar.' })
      ;(!ordem.trim() ? refOrdem : refProcesso).current?.focus()
      return
    }
    setAviso(null)
    setCancelando(true)
  }

  function escolherMotivo(motivo) {
    setEscolhendoMotivo(null)
    acionar('pausar', { idAtividadeParada: motivo.id })
  }

  function escolherAtividade(atividade) {
    const extras = { ...escolhendoAtividade.extras, idAtividade: atividade.id }
    setEscolhendoAtividade(null)
    acionar('iniciar', extras)
  }

  function confirmarPedido(evento) {
    evento.preventDefault()
    const valor = Number(pedindo.valor)
    if (!Number.isFinite(valor) || (pedindo.campo === 'quantidade' && valor <= 0)) {
      setAviso({ tipo: 'erro', texto: `Informe ${pedindo.rotulo.toLowerCase()}.` })
      return
    }
    const extras = { ...pedindo.extras, [pedindo.campo]: valor }
    setPedindo(null)
    acionar('finalizar', extras)
  }

  const aoTeclar = (proximo) => (evento) => {
    if (evento.key !== 'Enter') return
    evento.preventDefault()
    proximo?.current?.focus()
  }

  const bloqueado =
    ocupado || Boolean(pedindo) || Boolean(escolhendoAtividade) || Boolean(escolhendoMotivo)

  return (
    <>
      <main className="leitura">
        <h1 className="leitura__titulo">APONTAMENTO DE PRODUÇÃO</h1>
        <p className="leitura__subtitulo">
          Utilize o leitor de código de barras para identificar os dados abaixo.
        </p>

        <div className="leitura__linha">
          <div className="leitura__rotulo">
            <span className="leitura__icone">
              <IconeMatricula />
            </span>
            <span>
              <strong>MATRÍCULA DO COLABORADOR</strong>
              <small>Bipe o crachá antes de iniciar um processo</small>
            </span>
          </div>
          <div className="leitura__campo">
            <input
              ref={refMatricula}
              value={matricula}
              onChange={(e) => setMatricula(e.target.value)}
              onKeyDown={aoTeclar(refOrdem)}
              // Campo fica com a matricula do operador anterior (de proposito, ver estado
              // acima) — selecionar tudo ao focar garante que o proximo cracha bipado
              // SUBSTITUI o valor antigo em vez de concatenar em cima dele.
              onFocus={(e) => e.target.select()}
              disabled={bloqueado}
              autoComplete="off"
              // inputMode (nao type="number"): o leitor de codigo de barras digita como
              // teclado normal, e type="number" cortaria zeros a esquerda da matricula/
              // etiqueta — so troca o teclado virtual do celular pro numerico.
              inputMode="numeric"
              pattern="[0-9]*"
              aria-label="Matrícula do colaborador"
              autoFocus
            />
            <span className="leitura__marca" aria-hidden="true">
              <IconeMatricula />
            </span>
          </div>
        </div>

        <div className="leitura__linha">
          <div className="leitura__rotulo">
            <span className="leitura__icone">
              <IconeBarcode />
            </span>
            <span>
              <strong>1 - ORDEM DE SERVIÇO</strong>
              <small>Escaneie o código de barras da ordem de serviço</small>
            </span>
          </div>
          <div className="leitura__campo">
            <input
              ref={refOrdem}
              value={ordem}
              onChange={(e) => setOrdem(e.target.value)}
              onKeyDown={aoTeclar(refProcesso)}
              disabled={bloqueado}
              autoComplete="off"
              inputMode="numeric"
              pattern="[0-9]*"
              aria-label="Código de barras da ordem de serviço"
            />
            <span className="leitura__marca" aria-hidden="true">
              <IconeBarcode />
            </span>
          </div>
        </div>

        <div className="leitura__linha">
          <div className="leitura__rotulo">
            <span className="leitura__icone">
              <IconeProcesso />
            </span>
            <span>
              <strong>2 - ETAPA DO PROCESSO</strong>
              <small>Escaneie o código de barras da etapa do processo</small>
            </span>
          </div>
          <div className="leitura__campo">
            <input
              ref={refProcesso}
              value={processo}
              onChange={(e) => setProcesso(e.target.value)}
              onKeyDown={aoTeclar(refProcesso)}
              disabled={bloqueado}
              autoComplete="off"
              inputMode="numeric"
              pattern="[0-9]*"
              aria-label="Código de barras da etapa do processo"
            />
            <span className="leitura__marca" aria-hidden="true">
              <IconeProcesso />
            </span>
          </div>
        </div>

        <div className="leitura__acoes">
          <button className="botao botao--iniciar" onClick={() => acionar('iniciar')} disabled={bloqueado}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M10 8.5l6 3.5-6 3.5z" fill="currentColor" stroke="none" />
            </svg>
            {ocupado ? 'AGUARDE...' : 'INICIAR PROCESSO'}
          </button>

          <button className="botao botao--pausar" onClick={abrirPausa} disabled={bloqueado}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M10 8.5v7M14 8.5v7" strokeLinecap="round" />
            </svg>
            {ocupado ? 'AGUARDE...' : 'PAUSAR PROCESSO'}
          </button>

          <button
            className="botao botao--finalizar"
            /* Carimba o instante do toque: se a atividade pedir quantidade, os segundos
               gastos digitando nao podem entrar como tempo produzido. */
            onClick={() => acionar('finalizar', { instanteFinal: agoraLocalISO() })}
            disabled={bloqueado}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
            </svg>
            {ocupado ? 'AGUARDE...' : 'FINALIZAR PROCESSO'}
          </button>
        </div>

        <div className="leitura__cancelar">
          <button className="botao botao--cancelar" onClick={abrirCancelamento} disabled={bloqueado}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M9 9l6 6M15 9l-6 6" strokeLinecap="round" />
            </svg>
            CANCELAR APONTAMENTO
          </button>
          <small>Apontou errado (quantidade ou operação)? Leia a ordem e a etapa e toque aqui.</small>
        </div>

        {aviso && (
          <p className={`aviso aviso--${aviso.tipo}`} role={aviso.tipo === 'erro' ? 'alert' : 'status'}>
            {aviso.texto}
          </p>
        )}

      </main>

      {cancelando && (
        <ModalCancelarApontamento
          codigoOrdem={ordem.trim()}
          codigoProcesso={processo.trim()}
          matricula={matricula.trim()}
          adminLiberado={adminLiberado}
          onPedirSenha={onPedirSenhaCancelamento}
          onFechar={() => setCancelando(false)}
          onMudou={() => {
            limpar()
            onMudouAndamento?.()
          }}
        />
      )}

      {escolhendoMotivo && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Motivo da parada">
          <div className="modal__caixa">
            <h2 className="modal__titulo">Por que está parando?</h2>
            <p className="modal__texto">
              O tempo parado não conta como produção. Nos motivos do Nomus ele é gravado lá, separado do
              tempo produzido; "Pausa para refeição" e "Falta de material" ficam só neste terminal.
            </p>
            <div className="escolha escolha--modal">
              {escolhendoMotivo.motivos.map((m) => (
                <button key={m.id} className="escolha__opcao" onClick={() => escolherMotivo(m)}>
                  <strong>{m.nome}</strong>
                </button>
              ))}
            </div>
            <div className="modal__acoes">
              <button className="botao botao--neutro" onClick={() => setEscolhendoMotivo(null)}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {escolhendoAtividade && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Escolha a atividade">
          <div className="modal__caixa">
            <h2 className="modal__titulo">Qual atividade?</h2>
            <p className="modal__texto">
              Esta estação tem mais de uma atividade. Escolha a que descreve o que será feito agora.
            </p>
            <div className="escolha escolha--modal">
              {escolhendoAtividade.atividades.map((a) => (
                <button key={a.id} className="escolha__opcao" onClick={() => escolherAtividade(a)}>
                  <strong>{a.nome}</strong>
                  {a.aptQtdProduzida && <small>pede quantidade ao finalizar</small>}
                </button>
              ))}
            </div>
            <div className="modal__acoes">
              <button className="botao botao--neutro" onClick={() => setEscolhendoAtividade(null)}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {pedindo && (
        <div className="modal" role="dialog" aria-modal="true" aria-label={pedindo.rotulo}>
          <form className="modal__caixa" onSubmit={confirmarPedido}>
            <h2 className="modal__titulo">{pedindo.rotulo}</h2>
            {pedindo.erro && (
              <p className="aviso aviso--erro" role="alert">
                {pedindo.erro}
              </p>
            )}
            <p className="modal__texto">
              A atividade desta etapa exige este dado para gravar o apontamento no Nomus. O tempo já
              cronometrado está guardado.
            </p>
            <input
              ref={refQuantidade}
              className="modal__entrada"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={pedindo.valor}
              onChange={(e) => setPedindo((p) => ({ ...p, valor: e.target.value }))}
            />
            <div className="modal__acoes">
              <button type="button" className="botao botao--neutro" onClick={() => setPedindo(null)}>
                Cancelar
              </button>
              <button type="submit" className="botao botao--finalizar">
                Confirmar e finalizar
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  )
}
