import { useCallback, useEffect, useRef, useState } from 'react'
import { acessoAlmox, api } from '../api.js'
import { comUnidade, filtrarItens, itemPeloCodigo, numeroDigitado, ROTULO_SITUACAO, somarQuantidade, tintaEmKg } from '../almoxCampos.js'
import ModalConfirmar from './ModalConfirmar.jsx'
import TelaAlmoxarife from './TelaAlmoxarife.jsx'

const Icone = ({ d }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
)
const ICONE = {
  cracha: 'M3 5h18v14H3zM9 13a2 2 0 100-4 2 2 0 000 4zM5.5 16.5c.6-2 6.4-2 7 0M14.5 9.5h4M14.5 13h4',
  retirar: 'M12 4v12M7 11l5 5 5-5M5 20h14',
  devolver: 'M12 20V8M7 13l5-5 5 5M5 4h14',
  consultar: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16.5 16.5L21 21',
  almox: 'M3 9l9-5 9 5v10H3zM9 19v-6h6v6',
  cadeado: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3',
  ok: 'M5 12.5l4.5 4.5L19 7',
  voltar: 'M15 6l-6 6 6 6',
  mais: 'M12 5v14M5 12h14',
}

const ACOES = {
  RETIRADA: { titulo: 'SAÍDA DE MATERIAL', botao: 'CONFIRMAR SAÍDA', feito: 'SAÍDA REGISTRADA', classe: 'botao--pausar', icone: 'retirar' },
  DEVOLUCAO: { titulo: 'DEVOLVER MATERIAL', botao: 'CONFIRMAR DEVOLUÇÃO', feito: 'DEVOLUÇÃO REGISTRADA', classe: 'botao--iniciar', icone: 'devolver' },
  CONSULTA: { titulo: 'CONSULTAR ESTOQUE', icone: 'consultar' },
}

function Situacao({ item }) {
  return <span className={`almox__pill almox__pill--${item.situacao.toLowerCase()}`}>{item.situacao === 'OK' || item.situacao === 'SEM_USO' ? comUnidade(item.saldo, item.unidade) : `${comUnidade(item.saldo, item.unidade)} · ${ROTULO_SITUACAO[item.situacao]}`}</span>
}

/** Lista de itens com busca por nome/codigo, leitura de etiqueta e filtro por categoria. */
function EscolherItem({ itens, categorias, onEscolher, somenteConsulta, onCadastrar }) {
  const [busca, setBusca] = useState('')
  const [categoria, setCategoria] = useState('')
  const [erro, setErro] = useState(null)
  const visiveis = filtrarItens(itens, { busca, categoria }).slice(0, 40)

  function aoTeclar(e) {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const exato = itemPeloCodigo(itens, busca)
    if (exato && !somenteConsulta) return onEscolher(exato)
    if (exato) return setBusca(exato.codigo)
    if (visiveis.length === 1 && !somenteConsulta) return onEscolher(visiveis[0])
    setErro(visiveis.length === 0 ? `Nada encontrado para "${busca}". Confira a etiqueta ou digite parte do nome.` : null)
  }

  return (
    <>
      <div className="leitura__linha">
        <div className="leitura__rotulo">
          <span className="leitura__icone">
            <Icone d={ICONE.consultar} />
          </span>
          <span>
            <strong>ITEM</strong>
            <small>Bipe a etiqueta da prateleira ou digite parte do nome</small>
          </span>
        </div>
        <div className="leitura__campo">
          <input value={busca} onChange={(e) => (setBusca(e.target.value), setErro(null))} onKeyDown={aoTeclar} autoComplete="off" aria-label="Etiqueta ou nome do item" autoFocus />
        </div>
      </div>
      <div className="rnc__opcoes almox__categorias" role="radiogroup" aria-label="Categoria">
        {['', ...categorias].map((c) => (
          <button key={c || 'todas'} type="button" role="radio" aria-checked={categoria === c} className={`rnc__opcao ${categoria === c ? 'rnc__opcao--ativa' : ''}`} onClick={() => setCategoria(c)}>
            {c || 'Todas'}
          </button>
        ))}
      </div>
      {erro && <p className="aviso aviso--erro">{erro}</p>}
      <ul className="almox__itens">
        {visiveis.map((i) => (
          <li key={i.id}>
            <button type="button" className="almox__item" onClick={() => onEscolher(i)} disabled={somenteConsulta}>
              <span className="almox__item-nome">{i.nome}</span>
              <span className="almox__item-meta">
                <span>
                  {i.codigo}
                  {i.prateleira ? ` · Prateleira ${i.prateleira}` : ''}
                </span>
                <Situacao item={i} />
              </span>
              {somenteConsulta && i.diasRestantes != null && <span className="almox__item-dica">Dá para mais {i.diasRestantes} dia(s) no ritmo atual</span>}
            </button>
          </li>
        ))}
        {visiveis.length === 0 && <li className="vazio">Nenhum item com essa busca.</li>}
      </ul>
      {visiveis.length === 0 && (
        <button type="button" className="botao botao--neutro eps__ver-relatorio almox__area" onClick={() => onCadastrar(busca.trim())}>
          <Icone d={ICONE.mais} />
          CADASTRAR PRODUTO NOVO
        </button>
      )}
    </>
  )
}

/** Entrada do responsavel: nome (vai em cada movimento) e a senha propria do almoxarifado. */
function EntrarAlmox({ onEntrou }) {
  const [nome, setNome] = useState('')
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState(null)
  const [ocupado, setOcupado] = useState(false)

  async function entrar(e) {
    e.preventDefault()
    if (!nome.trim()) return setErro('Informe seu nome.')
    setOcupado(true)
    setErro(null)
    try {
      await api.almox.entrar(nome, senha)
      onEntrou()
    } catch (err) {
      setErro(err.message)
    } finally {
      setOcupado(false)
    }
  }

  return (
    <main className="leitura almox">
      <h1 className="leitura__titulo">ALMOXARIFADO</h1>
      <p className="leitura__subtitulo">Acesso só do responsável pelo almoxarifado.</p>
      <form className="entregas__painel eps__form almox__login" onSubmit={entrar}>
        <span className="leitura__icone almox__login-icone">
          <Icone d={ICONE.cadeado} />
        </span>
        <label className="rnc__campo">
          <span>Seu nome</span>
          <input className="modal__campo" value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" autoFocus />
        </label>
        <label className="rnc__campo">
          <span>Senha do almoxarifado</span>
          <input className="modal__campo" type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" />
        </label>
        {erro && <p className="aviso aviso--erro">{erro}</p>}
        <button type="submit" className="botao botao--iniciar" disabled={ocupado}>
          {ocupado ? 'Entrando...' : 'ENTRAR'}
        </button>
      </form>
    </main>
  )
}

/**
 * Almoxarifado, operado so pelo responsavel (senha propria, conferida no servidor). Na saida e
 * na devolucao ele bipa o cracha de quem recebe ou devolve, escolhe o item (etiqueta ou busca),
 * a quantidade e, na saida, a OS (opcional). A area do almoxarife (alertas, entrada, contagem,
 * cadastro) fica no botao de baixo.
 */
export default function TelaAlmoxarifado() {
  const [acesso, setAcesso] = useState(() => acessoAlmox())
  if (!acesso) return <EntrarAlmox onEntrou={() => setAcesso(acessoAlmox())} />
  return <Almoxarifado responsavel={acesso.nome} onSair={() => (api.almox.sair(), setAcesso(null))} />
}

function Almoxarifado({ responsavel, onSair }) {
  const [dados, setDados] = useState({ categorias: [], itens: [] })
  const [alertas, setAlertas] = useState(null)
  const [matricula, setMatricula] = useState('')
  const [acao, setAcao] = useState(null) // RETIRADA | DEVOLUCAO | CONSULTA
  const [item, setItem] = useState(null)
  const [quantidade, setQuantidade] = useState('')
  const [codigoOrdem, setCodigoOrdem] = useState('')
  const [feito, setFeito] = useState(null) // { movimento, item }
  const [excesso, setExcesso] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState(null)
  const [areaAlmoxarife, setAreaAlmoxarife] = useState(null) // null | { cadastrar }
  const refQtd = useRef(null)

  // Senha trocada no servidor (ou sessao invalida): volta pra tela de entrada.
  const tratarErro = useCallback(
    (e) => {
      if (e.status === 401) onSair()
      else setAviso({ tipo: 'erro', texto: e.message })
    },
    [onSair],
  )

  const carregar = useCallback(() => {
    api.almox.itens().then(setDados).catch(tratarErro)
    api.almox.alertas().then(setAlertas).catch(() => {})
  }, [tratarErro])

  useEffect(() => {
    carregar()
  }, [carregar])

  useEffect(() => {
    if (item) refQtd.current?.focus()
  }, [item])

  function comecar(novaAcao) {
    if (novaAcao !== 'CONSULTA' && !matricula.trim()) {
      setAviso({ tipo: 'erro', texto: 'Bipe o crachá de quem vai receber ou devolver o material.' })
      return
    }
    setAviso(null)
    setFeito(null)
    setItem(null)
    setQuantidade('')
    setCodigoOrdem('')
    setAcao(novaAcao)
  }

  function inicio() {
    setMatricula('') // proxima pessoa no balcao
    setAcao(null)
    setItem(null)
    setFeito(null)
    setAviso(null)
    carregar()
  }

  async function confirmar(confirmarExcesso = false) {
    const q = numeroDigitado(quantidade)
    if (!(q > 0)) return setAviso({ tipo: 'erro', texto: 'Informe a quantidade.' })
    setOcupado(true)
    setAviso(null)
    try {
      const r = await api.almox.movimentar({
        tipo: acao,
        itemId: item.id,
        quantidade,
        matricula: matricula.trim(),
        codigoOrdem: acao === 'RETIRADA' ? codigoOrdem.trim() : '',
        confirmarExcesso,
      })
      setExcesso(null)
      setFeito(r)
      carregar()
    } catch (e) {
      if (e.codigo === 'CONSUMO_ACIMA_DO_NORMAL') setExcesso(e.message)
      else tratarErro(e)
    } finally {
      setOcupado(false)
    }
  }

  async function desfazer() {
    setOcupado(true)
    try {
      await api.almox.desfazer(feito.movimento.id, { matricula: matricula.trim() })
      setFeito(null)
      setItem(null)
      setAviso({ tipo: 'ok', texto: 'Desfeito. O saldo voltou ao que era.' })
      carregar()
    } catch (e) {
      tratarErro(e)
    } finally {
      setOcupado(false)
    }
  }

  if (areaAlmoxarife) return <TelaAlmoxarife dados={dados} cadastrar={areaAlmoxarife.cadastrar} onMudou={carregar} onVoltar={() => (setAreaAlmoxarife(null), inicio())} />

  const config = acao ? ACOES[acao] : null
  const repor = alertas?.repor?.length ?? 0

  return (
    <main className="leitura almox">
      <h1 className="leitura__titulo">{config ? config.titulo : 'ALMOXARIFADO'}</h1>
      <p className="almox__responsavel">
        Responsável: <strong>{responsavel}</strong>
        <button type="button" className="almox__link" onClick={onSair}>
          sair
        </button>
      </p>

      {!acao && (
        <>
          <p className="leitura__subtitulo">Bipe o crachá de quem vai receber ou devolver o material e escolha a operação.</p>
          <div className="leitura__linha">
            <div className="leitura__rotulo">
              <span className="leitura__icone">
                <Icone d={ICONE.cracha} />
              </span>
              <span>
                <strong>CRACHÁ DE QUEM RECEBE OU DEVOLVE</strong>
                <small>Para consultar não precisa</small>
              </span>
            </div>
            <div className="leitura__campo">
              <input value={matricula} onChange={(e) => setMatricula(e.target.value)} onFocus={(e) => e.target.select()} inputMode="numeric" autoComplete="off" aria-label="Matrícula do colaborador" autoFocus />
            </div>
          </div>
          <div className="almox__acoes">
            {['RETIRADA', 'DEVOLUCAO', 'CONSULTA'].map((a) => (
              <button key={a} type="button" className={`botao almox__acao ${ACOES[a].classe ?? 'almox__acao--escura'}`} onClick={() => comecar(a)}>
                <Icone d={ICONE[ACOES[a].icone]} />
                {a === 'RETIRADA' ? 'SAÍDA' : a === 'DEVOLUCAO' ? 'DEVOLUÇÃO' : 'CONSULTAR'}
                <small>{a === 'RETIRADA' ? 'entregar material' : a === 'DEVOLUCAO' ? 'o que voltou' : 'tem? onde fica?'}</small>
              </button>
            ))}
          </div>
          {repor > 0 && (
            <p className="aviso almox__aviso-repor">
              {repor} {repor === 1 ? 'item precisa' : 'itens precisam'} de reposição. Veja a lista de compras na área do almoxarife.
            </p>
          )}
          <button type="button" className="botao botao--neutro eps__ver-relatorio almox__area" onClick={() => setAreaAlmoxarife({})}>
            <Icone d={ICONE.almox} />
            ÁREA DO ALMOXARIFE
          </button>
          <button type="button" className="botao botao--neutro eps__ver-relatorio almox__area" onClick={() => setAreaAlmoxarife({ cadastrar: { nome: '' } })}>
            <Icone d={ICONE.mais} />
            CADASTRAR PRODUTO NOVO
          </button>
        </>
      )}

      {acao && !item && !feito && (
        <>
          <button type="button" className="almox__voltar" onClick={inicio}>
            <Icone d={ICONE.voltar} /> Início
          </button>
          <EscolherItem itens={dados.itens} categorias={dados.categorias} onEscolher={setItem} somenteConsulta={acao === 'CONSULTA'} onCadastrar={(nome) => setAreaAlmoxarife({ cadastrar: { nome } })} />
        </>
      )}

      {acao && item && !feito && (
        <>
          <button type="button" className="almox__voltar" onClick={() => setItem(null)}>
            <Icone d={ICONE.voltar} /> Trocar item
          </button>
          <div className="almox__escolhido">
            <strong>{item.nome}</strong>
            <span>
              {item.codigo}
              {item.prateleira ? ` · Prateleira ${item.prateleira}` : ''} · tem <Situacao item={item} />
            </span>
          </div>
          <div className="leitura__linha">
            <div className="leitura__rotulo">
              <span className="leitura__icone">#</span>
              <span>
                <strong>QUANTIDADE ({item.unidade})</strong>
                <small>{tintaEmKg(item) ? 'Em kg (1 caixa = 25 kg)' : 'Digite ou use os botões'}</small>
              </span>
            </div>
            <div className="leitura__campo almox__qtd">
              <button type="button" className="almox__passo" onClick={() => setQuantidade((q) => somarQuantidade(q, -1))} aria-label="Menos 1" disabled={ocupado}>
                −
              </button>
              <input
                ref={refQtd}
                value={quantidade}
                onChange={(e) => setQuantidade(e.target.value.replace(/\./g, ',').replace(/[^\d,]/g, ''))}
                onKeyDown={(e) => e.key === 'Enter' && confirmar()}
                inputMode="decimal"
                autoComplete="off"
                aria-label="Quantidade"
                disabled={ocupado}
              />
              <button type="button" className="almox__passo" onClick={() => setQuantidade((q) => somarQuantidade(q, 1))} aria-label="Mais 1" disabled={ocupado}>
                +
              </button>
            </div>
          </div>
          <div className="rnc__opcoes almox__atalhos">
            {(tintaEmKg(item) ? [5, 10, 25] : [10, 50, 100, 500]).map((n) => (
              <button key={n} type="button" className="rnc__opcao" onClick={() => setQuantidade((q) => somarQuantidade(q, n))} disabled={ocupado}>
                +{n}
                {tintaEmKg(item) ? (n === 25 ? ' kg (1 caixa)' : ' kg') : ''}
              </button>
            ))}
            {quantidade && (
              <button type="button" className="rnc__opcao" onClick={() => setQuantidade('')} disabled={ocupado}>
                Zerar
              </button>
            )}
          </div>
          {acao === 'RETIRADA' && (
            <div className="leitura__linha">
              <div className="leitura__rotulo">
                <span className="leitura__icone">OS</span>
                <span>
                  <strong>PARA QUAL OS?</strong>
                  <small>Opcional. Bipe a etiqueta da ordem</small>
                </span>
              </div>
              <div className="leitura__campo">
                <input value={codigoOrdem} onChange={(e) => setCodigoOrdem(e.target.value)} inputMode="numeric" autoComplete="off" aria-label="Código da ordem de serviço" disabled={ocupado} />
              </div>
            </div>
          )}
          {aviso && <p className={`aviso aviso--${aviso.tipo}`}>{aviso.texto}</p>}
          <div className="leitura__acoes">
            <button type="button" className={`botao ${config.classe}`} onClick={() => confirmar()} disabled={ocupado}>
              <Icone d={ICONE[config.icone]} />
              {ocupado ? 'AGUARDE...' : config.botao}
            </button>
          </div>
        </>
      )}

      {feito && (
        <div className="almox__feito">
          <span className="almox__feito-ok">
            <Icone d={ICONE.ok} />
          </span>
          <h2>{config.feito}</h2>
          <p>
            {comUnidade(feito.movimento.quantidade, feito.item.unidade)} de {feito.item.nome}
            {feito.movimento.ordem ? ` para a ${feito.movimento.ordem.nomeOrdem ?? 'OS ' + feito.movimento.ordem.codigo}` : ''}
          </p>
          <p className={`aviso ${feito.item.situacao === 'OK' ? 'aviso--ok' : 'almox__aviso-repor'}`}>
            {feito.movimento.semSaldo
              ? `O sistema não tinha esse saldo. Ficou ${comUnidade(feito.item.saldo, feito.item.unidade)}: confira se faltou dar entrada.`
              : feito.item.situacao === 'OK'
                ? `Ficaram ${comUnidade(feito.item.saldo, feito.item.unidade)}.`
                : `Ficaram ${comUnidade(feito.item.saldo, feito.item.unidade)}. Está ${feito.item.situacao === 'ZERADO' ? 'zerado' : 'abaixo do mínimo'}: entrou na lista de compras.`}
          </p>
          <div className="almox__feito-botoes">
            <button type="button" className="botao almox__acao--escura" onClick={() => comecar(acao)}>
              {acao === 'RETIRADA' ? 'OUTRO ITEM PARA A MESMA PESSOA' : 'DEVOLVER OUTRO ITEM'}
            </button>
            <button type="button" className="botao botao--neutro eps__ver-relatorio" onClick={desfazer} disabled={ocupado}>
              DESFAZER (errei)
            </button>
            <button type="button" className="botao botao--neutro" onClick={inicio}>
              Início
            </button>
          </div>
        </div>
      )}

      {!item && !feito && aviso && <p className={`aviso aviso--${aviso.tipo}`}>{aviso.texto}</p>}

      {excesso && (
        <ModalConfirmar
          titulo="Quantidade acima do normal"
          mensagem={`${excesso} Registrar mesmo assim?`}
          textoConfirmar="Registrar mesmo assim"
          textoCancelar="Corrigir"
          confirmando={ocupado}
          onConfirmar={() => confirmar(true)}
          onCancelar={() => setExcesso(null)}
        />
      )}
    </main>
  )
}
