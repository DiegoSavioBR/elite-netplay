# Elite — Netplay V0.1 experimental

Derivação do TabStationToo (base: f68725cc22bdac6b56483e756e1bc527b6b0d17e).
Built on PCSX2, GPL-3.0-or-later. Não afiliado à Sony nem ao projeto PCSX2.
Os créditos, código original e a licença COPYING.GPLv3 acompanham este pacote.

## O que foi implementado

- Aba Online com criação/entrada em sala por seis caracteres e duas posições.
- Ambos escolhem sua BIOS e imagem de disco locais. A sala compara hashes de
  todos os bytes dos arquivos e a identificação da compilação. Nenhum desses
  arquivos é enviado ao relay.
- A compilação WebAssembly alterada recebe snapshots de 25 entradas por
  controle, numerados por quadro. Só libera um quadro quando existem os dois
  inputs. A thread da CPU emulada espera pela fila; a interface continua livre.
- Buffer inicial de 6 quadros (aprox. 100 ms em 60 Hz, além de tempos de processamento).
  Conexão e máquina lentas podem diminuir a velocidade dos dois. O delay não é
  adaptativo nesta versão; o ping mostrado é o RTT até o relay, não o ping direto.
- O primeiro jogador é o controle virtual 1 e o segundo o 2. Teclado e o
  mapeamento de gamepad do TabStationToo continuam sendo usados, cada jogador
  configurando o seu. A vibração do jogador remoto ainda não foi adaptada.
- Boot frio com RTC fixo, memory cards desativados e sincronização MTVU. A cada
  120 quadros é comparada uma amostra da memória EE; a conexão termina se a
  amostra divergir. Isso não detecta todas as divergências possíveis.
- Desconexão ou divergência encerra a sessão: recarregue a página e crie outra
  sala. Não há rollback, recuperação, espectadores ou Multitap nesta versão.
- O relay Python somente troca comandos e os dados mínimos de sessão.
  É experimental e não deve ser exposto como serviço público de produção.

## Importante: a compilação ainda é necessária

Este ZIP é o **código-fonte**, não o emulador já compilado.
O arquivo recebido originalmente não continha `pcsx2-wasm.wasm`,
`pcsx2-wasm.js` ou `pcsx2-wasm.data`. Foi alterado o código C++, portanto
não basta abrir index.html ou aproveitar a WebAssembly original sem reconstruir.

O ambiente onde o código foi preparado não tinha o SDK Emscripten 6.0.12
nem as dependências CMake/Ninja. A recompilação e o teste da partida real
continuam pendentes. Não foi usada BIOS nem ISO na preparação.

## Passo 1 — compilar no GitHub Actions

1. Extraia o ZIP em uma pasta vazia.
2. Crie no seu GitHub um repositório novo, por exemplo `elite-netplay`.
   Envie **somente o código desse pacote**, sem BIOS, ISO, memory cards ou
   arquivos pessoais. Pode usar GitHub Desktop para publicar a pasta como
   novo repositório. O código é GPL; mantenha a disponibilidade do código
   correspondente quando distribuir a compilação.
3. No repositório, abra a aba **Actions**, escolha **Build Elite Netplay**
   e clique em **Run workflow** (branch principal). Se o GitHub pedir,
   habilite os workflows.
4. Aguarde o job Build and test. Na primeira vez, a compilação das dependências
   e do núcleo pode levar bastante tempo (o workflow permite até 90 minutos).
   O workflow foi adaptado do build original para uma compilação manual e
   não publica automaticamente um site. Use a franquia de Actions disponível;
   não ative serviços pagos para este teste.
5. Se estiver verde, baixe o artefato **Elite-Netplay-V0.1-Web** ao final da
   execução e extraia em uma pasta chamada `web-build`. Dentro dela devem
   existir index.html, pcsx2-wasm.js, pcsx2-wasm.wasm e pcsx2-wasm.data.
   Se a compilação falhar, envie o log e o primeiro erro de Build pcsx2-wasm.
   A etapa Smoke test sem BIOS não substitui a prova de gameplay.

Alternativa: siga os comandos Build do README.md original em Linux com
Emscripten 6.0.12, CMake 4.4.4 e Ninja; depois execute
`python3 tools/wasm/assemble-site.py --out web-build`.

## Passo 2 — iniciar o servidor local

No Windows, instale Python 3 se necessário. Abra PowerShell dentro desta
pasta do projeto (não dentro de web-build) e execute:

```powershell
py -m pip install -r netplay/requirements.txt
py netplay/server.py --root web-build --port 8080
```

No Linux, substitua `py` por `python3`. Por padrão o serviço escuta apenas
127.0.0.1. Não altere o firewall ou abra portas do roteador para o primeiro
teste. Abra `http://127.0.0.1:8080/` no Chrome/Edge de desktop.

Para teste pela internet, será necessário um endereço HTTPS e WebSocket
seguro (WSS). Pode-se usar um túnel HTTPS temporário para a porta 8080, ou
o host que o Diego já possui se aceitar processos Python e HTTPS.
Não contrate VPS até validar o comportamento. Para uma VPS existente,
configure o reverse proxy para HTTPS e upgrade de WebSocket em /netplay;
não exponha a pasta de código, BIOS ou ISO. O servidor deve servir apenas
a pasta web-build ou funcionar como relay puro sem --root. A localização do
relay influencia o ping e será avaliada depois. Para os testes iniciais,
ambos podem usar a mesma URL de teste, com os arquivos locais.

## Passo 3 — efetuar o primeiro teste

1. Em dois computadores, abra a URL do site em Chrome ou Edge recentes.
2. Na aba Online, selecione as suas BIOS e ISOs locais idênticas, usando os
   seletores próprios do painel. Aguarde BIOS OK / Disco OK / Emulador OK.
   Remova os memory cards virtuais nos dois computadores se houver algum
   conectado. O modo online é um boot limpo.
3. Um participante clica Criar sala, envia o código e o outro clica Entrar.
   O campo Servidor fica vazio se o mesmo site serve o relay. Se o site e o
   relay estiverem separados, informe wss://endereço/netplay.
4. Cada jogador clica Estou pronto. O jogo só começa após os dois estarem
   prontos e os arquivos coincidirem.
5. Clique na tela do emulador para capturar o teclado. Se usar controle,
   pressione um botão para o navegador reconhecer. Configure os botões
   no painel dos controles do emulador; em online, cada dispositivo
   conectado não-desativado é combinado no próprio controle da sala.
6. Nos menus do jogo, vá a uma partida local com dois controles.
   Cada jogador deve controlar somente seu lado. Compare o placar e o
   tempo da partida nos dois monitores durante uma partida inteira.
7. Anote ping, velocidade, contador de quadros e qualquer mensagem de
   divergência. Se o jogo travar, use Sair / novo teste.

## Testes feitos durante o desenvolvimento

- Fila C++ SPSC: 100.000 snapshots entre duas threads; ordem, capacidade e
  valores verificados. Compilada com g++ nativo (não Emscripten).
- Relay: três testes WebSocket de integração, cobrindo espera dos dois
  jogadores, sequência de 121 quadros, comparação de amostra, arquivos
  diferentes, sequência incorreta e desconexão.
- Cliente JS: dois clientes usando o código real do painel, WebSocket real
  e **núcleo simulado**, com início após ambos estarem prontos e encerramento.
- Sintaxe JavaScript verificada com node --check.
- Teste de navegador opcional (netplay/test_browser.py) não conseguiu rodar
  neste ambiente por ausência do executável Chromium funcional.
- Compilação WebAssembly, boot, áudio, FPS e sincronização de uma partida
  real: **pendentes**. Possíveis fontes de divergência incluem temporização
  interna, estado da BIOS e emulação multithread. Não é produto pronto.

Para repetir testes locais (com Python/aiohttp, Node 24 e g++):
```sh
python3 netplay/test_relay.py -v
node netplay/test_client.cjs
g++ -std=c++17 -O2 -pthread netplay/test_queue.cpp -o /tmp/netplay-queue-test
/tmp/netplay-queue-test
```
