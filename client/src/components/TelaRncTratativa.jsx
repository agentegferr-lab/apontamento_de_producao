import { createContext, useContext, useEffect, useState } from 'react'
import { api } from '../api.js'
import { dataHoraCurta, definir } from '../rncCampos.js'
import { Selo } from './TelaRncLista.jsx'

// Os campos leem e escrevem no rascunho por caminho (ex.: ['decisao', 'tipo']).
const Rascunho = createContext(null)
const ler = (objeto, caminho) => caminho.reduce((o, k) => o?.[k], objeto)

function useCampo(caminho) {
  const { rascunho, mudar, fechada } = useContext(Rascunho)
  return [ler(rascunho, caminho), (v) => mudar(caminho, v), fechada]
}

function Campo({ rotulo, caminho, tipo = 'text', linhas, largo }) {
  const [valor, gravar, fechada] = useCampo(caminho)
  const props = { className: 'modal__campo', value: valor ?? '', onChange: (e) => gravar(e.target.value), disabled: fechada, 'aria-label': rotulo }
  return (
    <label className={`rnc__campo ${largo || linhas ? 'rnc__campo--largo' : ''}`}>
      <span>{rotulo}</span>
      {linhas ? <textarea rows={linhas} {...props} /> : <input type={tipo} {...props} />}
    </label>
  )
}

function Seletor({ rotulo, caminho, opcoes }) {
  const [valor, gravar, fechada] = useCampo(caminho)
  return (
    <label className="rnc__campo">
      <span>{rotulo}</span>
      <select className="seletor" value={valor ?? ''} onChange={(e) => gravar(e.target.value)} disabled={fechada}>
        <option value="">—</option>
        {opcoes.map((o) => (
          <option key={o.id ?? o} value={o.id ?? o}>
            {o.rotulo ?? o}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Escolha unica em botoes: opcoes [[valor, texto]]. Tocar de novo desmarca. */
function Escolha({ rotulo, caminho, opcoes }) {
  const [valor, gravar, fechada] = useCampo(caminho)
  return (
    <div className="rnc__campo rnc__campo--largo">
      <span>{rotulo}</span>
      <div className="rnc__opcoes">
        {opcoes.map(([v, t]) => (
          <button key={String(v)} type="button" className={`rnc__opcao ${valor === v ? 'rnc__opcao--ativa' : ''}`} aria-pressed={valor === v} onClick={() => gravar(valor === v ? null : v)} disabled={fechada}>
            {t}
          </button>
        ))}
      </div>
    </div>
  )
}

function Marcar({ rotulo, caminho }) {
  const [valor, gravar, fechada] = useCampo(caminho)
  return (
    <label className="rnc__marcar">
      <input type="checkbox" checked={Boolean(valor)} onChange={(e) => gravar(e.target.checked)} disabled={fechada} />
      <span>{rotulo}</span>
    </label>
  )
}

function Secao({ numero, titulo, nota, children }) {
  return (
    <section className="rnc__secao">
      <h2>
        <b>{numero}</b> {titulo}
      </h2>
      {nota && <p className="rnc__nota">{nota}</p>}
      <div className="rnc__grade">{children}</div>
    </section>
  )
}

const SIM_NAO = [
  [false, 'Não'],
  [true, 'Sim'],
]

/** Tratativa da RNC pela Qualidade: secoes 01 a 08 do FQ-001. Salva tudo de uma vez. */
export default function TelaRncTratativa({ id, opcoes, onVoltar }) {
  const [salva, setSalva] = useState(null) // ultima versao do servidor
  const [rascunho, setRascunho] = useState(null)
  const [alterado, setAlterado] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState(null)
  const [aprovador, setAprovador] = useState('')
  const [motivo, setMotivo] = useState(null) // null = nao esta cancelando

  function receber(r) {
    setSalva(r)
    setRascunho(r)
    setAlterado(false)
  }

  useEffect(() => {
    api.rnc.obter(id).then(receber).catch((e) => setAviso({ tipo: 'erro', texto: e.message }))
  }, [id])

  if (!rascunho || !opcoes) {
    return (
      <main className="entregas">
        <button type="button" className="botao botao--neutro eps__botao-topo" onClick={onVoltar}>
          ← Voltar
        </button>
        {aviso ? <p className="aviso aviso--erro">{aviso.texto}</p> : <p className="vazio">Carregando...</p>}
      </main>
    )
  }

  const fechada = salva.status === 'ENCERRADA' || salva.status === 'CANCELADA'
  const mudar = (caminho, valor) => {
    setRascunho((r) => definir(r, caminho, valor))
    setAlterado(true)
    setAviso(null)
  }

  async function executar(acao, mensagem) {
    setOcupado(true)
    setAviso(null)
    try {
      receber(await acao())
      setAviso({ tipo: 'ok', texto: mensagem })
      return true
    } catch (e) {
      setAviso({ tipo: 'erro', texto: e.message })
      return false
    } finally {
      setOcupado(false)
    }
  }

  const salvar = () => executar(() => api.rnc.salvar(id, rascunho), 'Salvo.')

  function voltar() {
    if (alterado && !window.confirm('Há alterações não salvas. Sair mesmo assim?')) return
    onVoltar()
  }

  async function enviarCancelamento() {
    if (await executar(() => api.rnc.cancelar(id, motivo), 'RNC cancelada.')) setMotivo(null)
  }

  const k = salva.criterios
  const acoes = rascunho.acoes ?? []

  return (
    <Rascunho.Provider value={{ rascunho, mudar, fechada }}>
      <main className="entregas rnc-tratativa">
        <div className="entregas__topo">
          <div>
            <h1 className="entregas__titulo">
              {salva.numero} <Selo r={salva} />
            </h1>
            <p className="entregas__subtitulo">
              Aberta em {dataHoraCurta(salva.abertaEm)} por {salva.emitente?.nome} · {salva.tipoProblema}
              {salva.prazo && (
                <span className={salva.atrasada ? 'eps__neg' : ''}>
                  {' '}
                  · prazo desta etapa: {dataHoraCurta(salva.prazo)}
                  {salva.atrasada ? ' (atrasada)' : ''}
                </span>
              )}
            </p>
            {salva.cancelada && <p className="aviso aviso--erro">Cancelada: {salva.cancelada.motivo}</p>}
          </div>
          <div className="entregas__acoes-topo">
            <button type="button" className="botao botao--neutro eps__botao-topo" onClick={voltar}>
              ← Voltar
            </button>
            <a className="botao botao--neutro eps__botao-topo" href={api.rnc.urlPdf(id)} target="_blank" rel="noreferrer">
              PDF (FQ-001)
            </a>
          </div>
        </div>

        {!fechada && <p className="rnc__alerta">Todos os campos são obrigatórios para encerrar (fotos são opcionais). Pode salvar aos poucos.</p>}

        <Secao numero="01" titulo="Identificação">
          <Seletor rotulo="Setor que detectou" caminho={['setorDeteccao']} opcoes={opcoes.setores} />
          <Seletor rotulo="Setor de origem" caminho={['setorOrigem']} opcoes={opcoes.setoresOrigem} />
          <Campo rotulo="Produto / material / serviço" caminho={['produto']} />
          <Campo rotulo="Código / lote / OP / NF" caminho={['referencia']} />
          <Campo rotulo="Quantidade afetada" caminho={['quantidade']} />
          <Seletor rotulo="Unidade" caminho={['unidade']} opcoes={opcoes.unidades} />
          <Campo rotulo="Cliente ou fornecedor envolvido" caminho={['clienteFornecedor']} largo />
          <Escolha rotulo="Origem" caminho={['origem']} opcoes={opcoes.origens.map((o) => [o.id, o.rotulo])} />
          {rascunho.origem === 'OUTRA' && <Campo rotulo="Qual origem?" caminho={['origemOutra']} largo />}
          <Escolha rotulo="Gravidade" caminho={['gravidade']} opcoes={opcoes.gravidades.map((g) => [g.id, g.rotulo])} />
          <p className="rnc__nota rnc__campo--largo">{opcoes.gravidades.map((g) => `${g.rotulo}: ${g.quando}`).join(' ')}</p>
          <Escolha rotulo="Reincidência" caminho={['reincidencia', 'sim']} opcoes={SIM_NAO} />
          {rascunho.reincidencia?.sim && <Campo rotulo="RNC anterior nº" caminho={['reincidencia', 'rncAnterior']} />}
          {k.anteriores.length > 0 && <p className="rnc__alerta rnc__campo--largo">Mesmo setor e problema nos últimos 90 dias: {k.anteriores.join(', ')}.</p>}
        </Secao>

        <Secao numero="02" titulo="Descrição da não conformidade" nota="Descreva o fato, não a opinião: o que deveria ser, o que foi encontrado e onde está o requisito.">
          <Campo rotulo="Requisito / especificação esperada (desenho, procedimento, pedido, norma)" caminho={['requisito']} linhas={2} />
          <Campo rotulo="O que foi encontrado — onde e quando foi detectado" caminho={['encontrado']} linhas={4} />
          <div className="rnc__campo rnc__campo--largo">
            <span>Evidências anexas</span>
            <div className="rnc__marcas">
              <Marcar rotulo="Foto" caminho={['evidencias', 'foto']} />
              <Marcar rotulo="Relatório de inspeção" caminho={['evidencias', 'relatorio']} />
              <Marcar rotulo="Amostra" caminho={['evidencias', 'amostra']} />
              <Marcar rotulo="E-mail do cliente" caminho={['evidencias', 'email']} />
              <Marcar rotulo="Outra" caminho={['evidencias', 'outra']} />
            </div>
          </div>
          {rascunho.evidencias?.outra && <Campo rotulo="Qual evidência?" caminho={['evidencias', 'outraTexto']} largo />}
          {salva.fotos.length > 0 && (
            <div className="rnc__fotos rnc__campo--largo">
              {salva.fotos.map((f) => (
                <a key={f} href={api.rnc.urlFoto(id, f)} target="_blank" rel="noreferrer">
                  <img src={api.rnc.urlFoto(id, f)} alt="Evidência" />
                </a>
              ))}
            </div>
          )}
        </Secao>

        <Secao numero="03" titulo="Disposição imediata (correção)" nota="Prazo: 24 horas. O item não conforme fica identificado e segregado até a decisão.">
          {opcoes.disposicoes.map((d) => (
            <div className="rnc__bloco rnc__campo--largo" key={d.id}>
              <Marcar rotulo={d.rotulo} caminho={['disposicoes', d.id, 'marcado']} />
              {rascunho.disposicoes?.[d.id]?.marcado && (
                <div className="rnc__grade">
                  <Campo rotulo="Quantidade" caminho={['disposicoes', d.id, 'quantidade']} />
                  <Campo rotulo="Responsável" caminho={['disposicoes', d.id, 'responsavel']} />
                  <Campo rotulo="Data" caminho={['disposicoes', d.id, 'data']} tipo="date" />
                  {d.id === 'CONCESSAO' && <Campo rotulo="Aprovado por" caminho={['disposicoes', d.id, 'aprovadoPor']} />}
                </div>
              )}
            </div>
          ))}
          <Escolha
            rotulo="Outros itens do mesmo lote / estoque verificados?"
            caminho={['outrosVerificados']}
            opcoes={[
              ['SIM', 'Sim'],
              ['NAO', 'Não'],
              ['NA', 'Não se aplica'],
            ]}
          />
          <Campo rotulo="Custo estimado da não conformidade (R$)" caminho={['custo']} />
        </Secao>

        <Secao numero="04" titulo="Necessidade de ação corretiva" nota="Um critério marcado já exige ação corretiva (seções 05 a 07). Sem nenhum, a RNC segue direto para o encerramento. Prazo: 2 dias úteis.">
          <Campo rotulo="Custo que exige ação — acima de (R$)" caminho={['custoLimite']} />
          <ul className="rnc__criterios rnc__campo--largo">
            {[
              [k.gravidadeAlta, 'Gravidade alta'],
              [k.reincidencia, 'Reincidência (2 ou mais em 90 dias)'],
              [k.clienteOuAuditoria, 'Reclamação de cliente ou auditoria'],
              [k.custoAcima, 'Custo acima do limite'],
            ].map(([marcado, nome]) => (
              <li key={nome} className={marcado ? 'rnc__criterio--sim' : ''}>
                {marcado ? '☑' : '☐'} {nome}
              </li>
            ))}
          </ul>
          <p className="rnc__nota rnc__campo--largo">
            {k.exige ? 'Há critério marcado: ação corretiva obrigatória.' : 'Nenhum critério marcado até a última vez que você salvou.'}
          </p>
          <Escolha
            rotulo="Decisão"
            caminho={['decisao', 'tipo']}
            opcoes={[
              ['ACAO', 'Abrir ação corretiva'],
              ['CORRECAO', 'Apenas correção — encerrar'],
            ]}
          />
          <Campo rotulo="Responsável pela decisão" caminho={['decisao', 'responsavel']} />
          <Campo rotulo="Data da decisão" caminho={['decisao', 'data']} tipo="date" />
        </Secao>

        {rascunho.decisao?.tipo === 'ACAO' && (
          <>
            <Secao numero="05" titulo="Análise de causa" nota='Feita pela Qualidade com o dono do processo. A causa raiz é de processo — nunca "falha humana" sozinha. Prazo (com o plano): 10 dias úteis.'>
              <Campo rotulo="Equipe da análise" caminho={['equipe']} largo />
              {[0, 1, 2, 3, 4].map((i) => (
                <Campo key={i} rotulo={i === 0 ? '1. Por que ocorreu a não conformidade?' : `${i + 1}. Por quê?`} caminho={['porques', i]} largo />
              ))}
              {opcoes.ishikawa.map((m) => (
                <div className="rnc__bloco rnc__campo--largo" key={m.id}>
                  <Marcar rotulo={`${m.rotulo} — ${m.dica}`} caminho={['ishikawa', m.id, 'marcado']} />
                  {rascunho.ishikawa?.[m.id]?.marcado && <Campo rotulo="Como contribuiu" caminho={['ishikawa', m.id, 'descricao']} largo />}
                </div>
              ))}
              <Campo rotulo="Causa raiz identificada" caminho={['causaRaiz']} linhas={3} />
            </Secao>

            <Secao numero="06" titulo="Plano de ação (5W2H)" nota="Uma linha por ação. Toda ação ataca a causa raiz e tem responsável e prazo.">
              {acoes.map((_, i) => (
                <div className="rnc__bloco rnc__campo--largo" key={i}>
                  <div className="rnc__bloco-topo">
                    <strong>Ação {i + 1}</strong>
                    <Marcar rotulo="Concluída (OK)" caminho={['acoes', i, 'ok']} />
                    {!fechada && (
                      <button type="button" className="botao botao--neutro eps__cancelar" onClick={() => mudar(['acoes'], acoes.filter((__, j) => j !== i))}>
                        Remover
                      </button>
                    )}
                  </div>
                  <div className="rnc__grade">
                    <Campo rotulo="O quê (ação)" caminho={['acoes', i, 'oque']} largo />
                    <Campo rotulo="Por quê" caminho={['acoes', i, 'porque']} largo />
                    <Campo rotulo="Quem" caminho={['acoes', i, 'quem']} />
                    <Campo rotulo="Onde" caminho={['acoes', i, 'onde']} />
                    <Campo rotulo="Quando (prazo)" caminho={['acoes', i, 'quando']} tipo="date" />
                    <Campo rotulo="Quanto (R$)" caminho={['acoes', i, 'custo']} />
                    <Campo rotulo="Como" caminho={['acoes', i, 'como']} largo />
                  </div>
                </div>
              ))}
              {!fechada && (
                <button type="button" className="botao botao--neutro eps__botao-topo" onClick={() => mudar(['acoes'], [...acoes, { oque: '' }])}>
                  + Adicionar ação
                </button>
              )}
              <Campo rotulo="Documentos a atualizar (procedimento, instrução de trabalho, plano de inspeção)" caminho={['documentosAtualizar']} largo />
            </Secao>

            <Secao numero="07" titulo="Verificação de eficácia" nota="Entre 30 e 90 dias após concluir as ações. Se não foi eficaz, refaça a análise de causa (seção 05).">
              <Campo rotulo="Data prevista" caminho={['verificacao', 'dataPrevista']} tipo="date" />
              <Campo rotulo="Data da verificação" caminho={['verificacao', 'data']} tipo="date" />
              <Escolha rotulo="Nova ocorrência no período?" caminho={['verificacao', 'novaOcorrencia']} opcoes={SIM_NAO} />
              {rascunho.verificacao?.novaOcorrencia && <Campo rotulo="RNC nº" caminho={['verificacao', 'rncNova']} />}
              <Escolha
                rotulo="Resultado"
                caminho={['verificacao', 'resultado']}
                opcoes={[
                  ['EFICAZ', 'Eficaz'],
                  ['NAO_EFICAZ', 'Não eficaz'],
                ]}
              />
              <Campo rotulo="Como foi verificado (inspeções, lotes, período observado)" caminho={['verificacao', 'como']} linhas={3} />
            </Secao>
          </>
        )}

        <Secao numero="08" titulo="Encerramento" nota="As assinaturas são feitas no PDF impresso.">
          <Campo rotulo="Responsável pelas ações — nome" caminho={['assinaturas', 'responsavelAcoes', 'nome']} />
          <Campo rotulo="Data" caminho={['assinaturas', 'responsavelAcoes', 'data']} tipo="date" />
          <Campo rotulo="Verificação — Qualidade — nome" caminho={['assinaturas', 'qualidade', 'nome']} />
          <Campo rotulo="Data" caminho={['assinaturas', 'qualidade', 'data']} tipo="date" />
          {salva.encerradaEm && (
            <p className="rnc__campo--largo">
              Encerramento aprovado por <strong>{salva.assinaturas.aprovacao.nome}</strong> em {dataHoraCurta(salva.encerradaEm)}.
            </p>
          )}
          {!fechada && salva.pendencias.length > 0 && (
            <details className="rnc__alerta rnc__campo--largo" open={salva.status === 'ENCERRAMENTO'}>
              <summary>
                <strong>Faltam {salva.pendencias.length} campo(s) para encerrar</strong> (conforme o que já foi salvo)
              </summary>
              <ul>
                {salva.pendencias.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </details>
          )}
          {salva.status === 'ENCERRAMENTO' && (
            <div className="rnc__encerrar rnc__campo--largo">
              <input className="modal__campo" value={aprovador} onChange={(e) => setAprovador(e.target.value)} placeholder="Quem aprova o encerramento" aria-label="Quem aprova o encerramento" />
              <button type="button" className="botao botao--iniciar eps__botao-topo" disabled={ocupado || alterado || !aprovador.trim() || salva.pendencias.length > 0} onClick={() => executar(() => api.rnc.encerrar(id, aprovador), 'RNC encerrada.')}>
                Encerrar RNC
              </button>
              {alterado && <small>Salve as alterações antes de encerrar.</small>}
            </div>
          )}
        </Secao>

        {!fechada && (
          <div className="rnc__barra">
            {aviso && <p className={`aviso aviso--${aviso.tipo}`}>{aviso.texto}</p>}
            {motivo === null ? (
              <>
                <button type="button" className="botao botao--cancelar eps__botao-topo" onClick={() => setMotivo('')} disabled={ocupado}>
                  Cancelar RNC
                </button>
                <button type="button" className="botao botao--iniciar eps__botao-topo" onClick={salvar} disabled={ocupado || !alterado}>
                  {ocupado ? 'Salvando...' : 'Salvar'}
                </button>
              </>
            ) : (
              <>
                <input className="modal__campo rnc__busca" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo do cancelamento" aria-label="Motivo do cancelamento" autoFocus />
                <button type="button" className="botao botao--neutro eps__botao-topo" onClick={() => setMotivo(null)}>
                  Voltar
                </button>
                <button type="button" className="botao botao--finalizar eps__botao-topo" onClick={enviarCancelamento} disabled={ocupado || !motivo.trim()}>
                  Confirmar cancelamento
                </button>
              </>
            )}
          </div>
        )}
        {fechada && aviso && <p className={`aviso aviso--${aviso.tipo}`}>{aviso.texto}</p>}
      </main>
    </Rascunho.Provider>
  )
}
