import { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { reduzirFoto } from '../rncCampos.js'
import TelaRncLista from './TelaRncLista.jsx'
import TelaRncTratativa from './TelaRncTratativa.jsx'

const Icone = ({ d }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
)
const ICONES = {
  matricula: 'M3 5h18v14H3zM9 13a2 2 0 100-4 2 2 0 000 4zM5.5 16.5c.6-2 6.4-2 7 0M14.5 9.5h4M14.5 13h4',
  ordem: 'M3 5v14M6.5 5v14M10 5v10M13.5 5v14M17 5v10M20.5 5v14',
  local: 'M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.800 7 11 7 11zM12 12.5a2.500 2.500 0 100-5 2.500 2.500 0 000 5z',
  origem: 'M4 12h12M12 6l6 6-6 6M4 5v14',
  problema: 'M12 3l10 18H2L12 3zM12 10v5M12 18h.01',
  quantidade: 'M9 4L7 20M17 4l-2 16M4.5 9h16M3.5 15h16',
  foto: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16.5a3.500 3.500 0 100-7 3.500 3.500 0 000 7z',
  texto: 'M5 6h14M5 11h14M5 16h9',
}

function Linha({ icone, titulo, dica, children, classe = '' }) {
  return (
    <div className="leitura__linha">
      <div className="leitura__rotulo">
        <span className="leitura__icone">
          <Icone d={ICONES[icone]} />
        </span>
        <span>
          <strong>{titulo}</strong>
          <small>{dica}</small>
        </span>
      </div>
      <div className={`leitura__campo ${classe}`}>{children}</div>
    </div>
  )
}

function Opcoes({ rotulo, opcoes, valor, onEscolher, desabilitado }) {
  return (
    <div className="rnc__opcoes" role="radiogroup" aria-label={rotulo}>
      {opcoes.map((o) => (
        <button
          key={o}
          type="button"
          role="radio"
          aria-checked={valor === o}
          className={`rnc__opcao ${valor === o ? 'rnc__opcao--ativa' : ''}`}
          onClick={() => onEscolher(o)}
          disabled={desabilitado}
        >
          {o}
        </button>
      ))}
    </div>
  )
}

const VAZIO = { codigoOrdem: '', setorDeteccao: '', setorOrigem: '', tipoProblema: '', quantidade: '', unidade: 'm²', descricao: '', produto: '' }

/**
 * Nao conformidade (formulario FQ-001). Esta tela e a ABERTURA, feita pelo operador: cracha,
 * ordem (opcional), onde, o que, quanto, foto. A tratativa (lista e secoes 03 a 08) fica atras
 * da senha de administrador — ver TelaRncLista.jsx e TelaRncTratativa.jsx.
 */
export default function TelaRnc({ adminLiberado = false, onPedirSenha }) {
  const [visao, setVisao] = useState('abrir') // 'abrir' | 'lista' | id da RNC em tratativa
  const [querLista, setQuerLista] = useState(false) // pediu a lista e esta digitando a senha
  const [opcoes, setOpcoes] = useState(null)
  const [matricula, setMatricula] = useState('')
  const [f, setF] = useState(VAZIO)
  const [ordem, setOrdem] = useState(null) // dados da OS lida
  const [erroOrdem, setErroOrdem] = useState(null)
  const [fotos, setFotos] = useState([]) // { blob, url }
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState(null)
  const refOrdem = useRef(null)

  const mudar = (campo) => (valor) => setF((atual) => ({ ...atual, [campo]: valor }))

  useEffect(() => {
    api.rnc.opcoes().then(setOpcoes).catch((e) => setAviso({ tipo: 'erro', texto: e.message }))
  }, [])

  useEffect(() => {
    if (querLista && adminLiberado) {
      setQuerLista(false)
      setVisao('lista')
    }
  }, [querLista, adminLiberado])

  function abrirLista() {
    if (adminLiberado) return setVisao('lista')
    setQuerLista(true)
    onPedirSenha?.()
  }

  async function buscarOrdem() {
    const codigo = f.codigoOrdem.trim()
    if (!codigo) return (setOrdem(null), setErroOrdem(null))
    if (ordem?.codigo === codigo) return
    setErroOrdem(null)
    try {
      setOrdem(await api.rnc.ordem(codigo))
    } catch (e) {
      setOrdem(null)
      setErroOrdem(e.message)
    }
  }

  async function escolherFotos(e) {
    const arquivos = [...e.target.files]
    e.target.value = '' // permite escolher a mesma foto de novo
    try {
      const novas = []
      for (const arquivo of arquivos.slice(0, (opcoes?.maxFotos ?? 5) - fotos.length)) {
        const blob = await reduzirFoto(arquivo)
        novas.push({ blob, url: URL.createObjectURL(blob) })
      }
      setFotos((atuais) => [...atuais, ...novas])
    } catch {
      setAviso({ tipo: 'erro', texto: 'Não consegui ler essa foto. Tente tirar outra.' })
    }
  }

  function removerFoto(url) {
    URL.revokeObjectURL(url)
    setFotos((atuais) => atuais.filter((x) => x.url !== url))
  }

  async function abrir() {
    // Tudo obrigatorio, menos a foto (o servidor confere de novo).
    const falta = [
      [!matricula.trim(), 'Bipe o crachá ou digite a matrícula.'],
      [!f.codigoOrdem.trim() && !f.produto.trim(), 'Bipe a ordem de serviço ou escreva o produto.'],
      [!f.setorDeteccao, 'Escolha onde o problema foi detectado.'],
      [!f.setorOrigem, 'Escolha o setor de origem (ou "Não sei").'],
      [!f.tipoProblema, 'Escolha o que aconteceu.'],
      [!f.quantidade, 'Informe a quantidade afetada.'],
      [!f.descricao.trim(), 'Descreva o que aconteceu.'],
    ].find(([faltando]) => faltando)?.[1]
    if (falta) return setAviso({ tipo: 'erro', texto: falta })
    setAviso(null)
    setOcupado(true)
    try {
      const nova = await api.rnc.abrir({ ...f, matricula: matricula.trim() })
      // A RNC ja existe: foto que falhar nao desfaz a abertura, so avisa.
      let falharam = 0
      for (const foto of fotos) await api.rnc.enviarFoto(nova.id, foto.blob).catch(() => (falharam += 1))
      fotos.forEach((x) => URL.revokeObjectURL(x.url))
      setFotos([])
      setF(VAZIO)
      setOrdem(null)
      setAviso(
        falharam
          ? { tipo: 'erro', texto: `${nova.numero} aberta, mas ${falharam} foto(s) não foram enviadas. Avise a Qualidade.` }
          : { tipo: 'ok', texto: `${nova.numero} aberta. Identifique e separe o material até a Qualidade decidir.` },
      )
    } catch (e) {
      setAviso({ tipo: 'erro', texto: e.message })
    } finally {
      setOcupado(false)
    }
  }

  if (visao === 'lista') {
    return <TelaRncLista opcoes={opcoes} onAbrir={setVisao} onVoltar={() => setVisao('abrir')} />
  }
  if (visao !== 'abrir') {
    return <TelaRncTratativa id={visao} opcoes={opcoes} onVoltar={() => setVisao('lista')} />
  }

  return (
    <main className="leitura rnc">
      <h1 className="leitura__titulo">ABRIR NÃO CONFORMIDADE</h1>
      <p className="leitura__subtitulo">Preencha todos os campos (a foto é opcional). A Qualidade cuida do restante.</p>

      <Linha icone="matricula" titulo="MATRÍCULA DO COLABORADOR" dica="Bipe o crachá">
        <input
          value={matricula}
          onChange={(e) => setMatricula(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && refOrdem.current?.focus()}
          onFocus={(e) => e.target.select()}
          inputMode="numeric"
          autoComplete="off"
          aria-label="Matrícula do colaborador"
          disabled={ocupado}
          autoFocus
        />
      </Linha>

      <Linha icone="ordem" titulo="1 - ORDEM DE SERVIÇO" dica="Bipe a etiqueta. Sem OS, escreva o produto" classe="rnc__coluna">
        <input
          ref={refOrdem}
          value={f.codigoOrdem}
          onChange={(e) => (mudar('codigoOrdem')(e.target.value), setOrdem(null), setErroOrdem(null))}
          onKeyDown={(e) => e.key === 'Enter' && buscarOrdem()}
          onBlur={buscarOrdem}
          inputMode="numeric"
          autoComplete="off"
          aria-label="Código de barras da ordem de serviço"
          disabled={ocupado}
        />
        {ordem && (
          <p className="rnc__ordem">
            <strong>{[ordem.nomeOrdem, ordem.pedido].filter(Boolean).join(' · ')}</strong>
            {ordem.produto && <span>{ordem.produto}</span>}
            {ordem.cliente && <span>{ordem.cliente}</span>}
          </p>
        )}
        {erroOrdem && <p className="aviso aviso--erro">{erroOrdem}</p>}
        {!f.codigoOrdem.trim() && (
          <input className="rnc__texto" value={f.produto} onChange={(e) => mudar('produto')(e.target.value)} placeholder="Sem OS? Escreva o produto ou material" aria-label="Produto ou material" disabled={ocupado} />
        )}
      </Linha>

      <Linha icone="local" titulo="2 - ONDE VOCÊ VIU" dica="Setor que detectou" classe="rnc__coluna">
        <Opcoes rotulo="Setor que detectou" opcoes={opcoes?.setores ?? []} valor={f.setorDeteccao} onEscolher={mudar('setorDeteccao')} desabilitado={ocupado} />
      </Linha>

      <Linha icone="origem" titulo="3 - DE ONDE VEIO" dica="Setor de origem do problema" classe="rnc__coluna">
        <Opcoes rotulo="Setor de origem" opcoes={opcoes?.setoresOrigem ?? []} valor={f.setorOrigem} onEscolher={mudar('setorOrigem')} desabilitado={ocupado} />
      </Linha>

      <Linha icone="problema" titulo="4 - O QUE ACONTECEU" dica="Toque no problema" classe="rnc__coluna">
        <Opcoes rotulo="O que aconteceu" opcoes={opcoes?.tiposProblema ?? []} valor={f.tipoProblema} onEscolher={mudar('tipoProblema')} desabilitado={ocupado} />
      </Linha>

      <Linha icone="quantidade" titulo="5 - QUANTIDADE AFETADA" dica="Quanto foi afetado" classe="rnc__coluna">
        <input
          value={f.quantidade}
          onChange={(e) => mudar('quantidade')(e.target.value.replace(/\./g, ',').replace(/[^\d,]/g, ''))}
          inputMode="decimal"
          autoComplete="off"
          aria-label="Quantidade afetada"
          disabled={ocupado}
        />
        <Opcoes rotulo="Unidade" opcoes={opcoes?.unidades ?? []} valor={f.unidade} onEscolher={mudar('unidade')} desabilitado={ocupado} />
      </Linha>

      <Linha icone="foto" titulo="6 - FOTO" dica="Opcional, mas ajuda na análise" classe="rnc__coluna">
        <div className="rnc__fotos">
          {fotos.map((x) => (
            <figure key={x.url}>
              <img src={x.url} alt="Foto da não conformidade" />
              <button type="button" onClick={() => removerFoto(x.url)} aria-label="Remover foto" disabled={ocupado}>
                ×
              </button>
            </figure>
          ))}
          {fotos.length < (opcoes?.maxFotos ?? 5) && (
            <label className="rnc__tirar">
              <Icone d={ICONES.foto} />
              Tirar foto
              <input type="file" accept="image/*" capture="environment" onChange={escolherFotos} disabled={ocupado} />
            </label>
          )}
        </div>
      </Linha>

      <Linha icone="texto" titulo="7 - DESCREVA" dica="O que viu, onde e quando">
        <textarea
          className="rnc__texto"
          rows={3}
          value={f.descricao}
          onChange={(e) => mudar('descricao')(e.target.value)}
          placeholder="Conte o que viu, onde e quando"
          aria-label="Descrição"
          maxLength={2000}
          disabled={ocupado}
        />
      </Linha>

      {aviso && (
        <p className={`aviso aviso--${aviso.tipo}`} role={aviso.tipo === 'erro' ? 'alert' : 'status'}>
          {aviso.texto}
        </p>
      )}

      <div className="leitura__acoes">
        <button type="button" className="botao botao--finalizar" onClick={abrir} disabled={ocupado}>
          <Icone d={ICONES.problema} />
          {ocupado ? 'ENVIANDO...' : 'ABRIR NÃO CONFORMIDADE'}
        </button>
        <button type="button" className="botao botao--neutro eps__ver-relatorio" onClick={abrirLista} disabled={ocupado}>
          <Icone d={ICONES.texto} />
          ACOMPANHAR RNCs
        </button>
      </div>
    </main>
  )
}
