# Guia de Teste Beta Privado — Duna Stereo Phaser (`0.6.0-beta.1`)

Obrigado por participar do beta privado do **Duna Stereo Phaser**!  
Este guia foi feito para músicos, produtores e engenheiros de som — você não precisa de nenhuma ferramenta de programação. O teste completo leva cerca de **20 a 30 minutos**.

---

## 1. Qual formato devo instalar? (CLAP ou VST3?)

O pacote inclui dois formatos de plugin:
- **CLAP (`Duna Stereo Phaser.clap`):** Recomendado se você usa **REAPER**, **Bitwig Studio**, **FL Studio (2024+)** ou **Studio One (6.5+)**.
- **VST3 (`Duna Stereo Phaser.vst3`):** Use se você trabalha no **Ableton Live**, **Cubase / Nuendo**, **Audacity**, **Waveform** ou qualquer outra DAW compatível com VST3.

> Se sua DAW aceita ambos (como REAPER ou FL Studio), vale testar **os dois** ou começar pelo **CLAP**.

---

## 2. Como instalar

Extraia o arquivo `.zip` recebido e copie o arquivo/pasta do plugin para a pasta padrão do seu sistema:

### Windows (64 bits)
- **CLAP:** copie `CLAP\Duna Stereo Phaser.clap` para  
  `C:\Program Files\Common Files\CLAP\`
- **VST3:** copie a pasta `VST3\Duna Stereo Phaser.vst3` para  
  `C:\Program Files\Common Files\VST3\`

### macOS (Apple Silicon)
- **CLAP:** copie `CLAP/Duna Stereo Phaser.clap` para  
  `~/Library/Audio/Plug-Ins/CLAP/`
- **VST3:** copie `VST3/Duna Stereo Phaser.vst3` para  
  `~/Library/Audio/Plug-Ins/VST3/`

### Linux (x64)
- **CLAP:** copie `CLAP/Duna Stereo Phaser.clap` para `~/.clap/`
- **VST3:** copie `VST3/Duna Stereo Phaser.vst3` para `~/.vst3/`

> **Aviso transparente sobre assinatura digital (Beta Privado):**  
> Esta versão `0.6.0-beta.1` **ainda não possui assinatura digital comercial** (Authenticode no Windows / Developer ID + notarização no macOS). Por isso, o Windows SmartScreen ou o Gatekeeper do macOS podem exibir um aviso na primeira abertura.  
> **Nunca desative seu antivírus nem desative as proteções globais do sistema operacional.** Confira primeiro a origem do arquivo (e, se desejar, o arquivo `SHA256SUMS.txt` incluso no zip). No macOS, caso o sistema bloqueie o bundle por não estar assinado, revise a permissão pontualmente em *Ajustes do Sistema → Privacidade e Segurança*.

---

## 3. Como carregar na DAW e conferir a versão

1. Feche e reabra sua DAW (ou execute um **Rescan** de plugins nas preferências da DAW).
2. Crie uma pista de áudio **estéreo** (guitarra limpa, guitarra com drive, piano elétrico/Rhodes, sintetizador, baixo ou bateria/loop) e insira o **Duna Stereo Phaser**.
3. No gerenciador de plugins da DAW (ou clicando com o botão direito nas propriedades do plugin), confirme que o nome aparece como **`Duna Stereo Phaser`** e a versão é **`0.6.0-beta.1`** (ou `0.6.0`).

---

## 4. Roteiro de Teste Prático (20–30 minutos)

Siga estes 12 passos rápidos e anote qualquer comportamento estranho:

1. **Carregamento inicial:** Insira o plugin em uma pista com som tocando. Ele abre sem travar e processa áudio imediatamente?
2. **Tamanho e nitidez da janela:** A interface `960×500` abre completa, sem cortes, sem bordas pretas estranhas e com cliques alinhados nos botões? (Principalmente se você usa monitor 4K ou escala de tela 125% / 150% / 200%.)
3. **Knob principal (`SPEED`) e ajuste fino:** Arraste o knob grande `SPEED` para cima e para baixo. Segure **Shift** no meio do movimento — o valor deve continuar suave, **sem dar pulos**. Teste também a **rodinha do mouse** e o **duplo clique** (volta ao padrão `2.00 Hz`).
4. **Todos os 10 presets de fábrica:** Clique nas setas `<` e `>` no topo para passar por todos os 10 presets (*Reference Calibration*, *Script Slow*, *Script Classic*, *Script Fast*, *Deep Sweep*, *Funk Phase*, *Vintage Mismatch*, *Block Resonance*, *Subtle Synth*, *Experimental Bias*). O som muda de forma limpa, sem estalos violentos ou silêncio travado?
5. **Chave `PAPER` / `VINTAGE` e controles secundários:** Alterne entre `PAPER` e `VINTAGE`, e mexa em `STAGES`, `FEEDBACK`, `SPREAD`, `BIAS`, `DEPTH` e `DUTY`. Tudo responde suavemente?
6. **Estéreo (`STEREO PHASE`) e `MIX`:** Com o som tocando, leve `STEREO PHASE` para `90°` e `180°`, e varie `MIX` de `0%` a `100%`. Note a imagem estéreo e verifique se existe algum estalo ao mover o `MIX` rapidamente.
7. **Botão `BYPASS` (tecla laranja):** Com uma nota sustentada ou acorde tocando, ligue e desligue o `BYPASS` várias vezes. A transição deve ser limpa (sem clique/pop alto) e o LED deve refletir o estado corretamente.
8. **Automação da DAW:** Grave ou desenhe uma automação rápida para `Speed`, `Mix` e `Bypass` na timeline da DAW. Teste tanto com a janela do plugin **aberta** quanto **fechada**.
9. **Salvar e reabrir o projeto:** Monte uma regulagem personalizada (fora dos presets), salve o projeto da DAW, feche a DAW completamente, reabra o projeto e confira se **todos os controles e o som voltaram exatamente iguais**.
10. **Abrir e fechar a janela várias vezes:** Abra e feche a janela do editor 10 vezes seguidas enquanto o áudio toca. Verifique se há travamento, queda de FPS ou uso excessivo de CPU.
11. **Múltiplas instâncias:** Duplique a pista (ex.: 4 a 8 instâncias tocando juntas com ajustes diferentes). O consumo de CPU permanece baixo e cada instância mantém seu próprio som de forma independente?
12. **Troca de taxa de amostragem / buffer (se possível):** Se sua interface permitir, teste em `44.1 kHz` ou `48 kHz` (e opcionalmente `96 kHz`) com buffer pequeno (ex.: `64` ou `128` amostras).

---

## 5. Perguntas Musicais (Opinião Sincera)

Não existem respostas "certas" — queremos ouvir sua percepção real, inclusive críticas:
- Em quais instrumentos você testou (guitarra limpa, distorcida, synth, Rhodes, baixo, voz, bateria)?
- Como você descreveria a sonoridade geral do phaser nos presets clássicos (*Script Slow / Classic*) e no modo com ressonância (*Block Resonance*)?
- O alcance dos controles (`SPEED`, `FEEDBACK`, `STEREO PHASE`, `MIX`) parece natural e fácil de regular, ou algum parâmetro parece sensível demais / tímido demais?
- O que faltou ou atrapalhou seu fluxo de trabalho durante uma sessão real?
- Em que situações você usaria (ou não usaria) este plugin em uma mixagem ou gravação de verdade?

---

## 6. Como reportar bugs ou travamentos

Use o arquivo **`BETA_FEEDBACK_TEMPLATE_PT_BR.md`** (ou copie as perguntas de lá) e inclua sempre:
- Sistema operacional e escala do monitor (ex.: Windows 11, monitor 150%)
- DAW, versão da DAW e formato usado (`CLAP` ou `VST3`)
- Taxa de amostragem e tamanho de buffer (ex.: `48 kHz / 128 samples`)
- Passos exatos para reproduzir o problema (e, se possível, um print ou vídeo curto da tela)

---

## 7. Como desinstalar

Feche a DAW e apague o arquivo/pasta `Duna Stereo Phaser.clap` e/ou `Duna Stereo Phaser.vst3` das pastas da Seção 2. O plugin não altera o registro do Windows, não instala serviços em segundo plano e não cria arquivos ocultos de telemetria.
