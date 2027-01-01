# Elite Netplay V0.3 — desempenho experimental

Derivação do TabStationToo. Built on PCSX2, GPL-3.0-or-later.
Não afiliado à Sony nem ao projeto PCSX2.

## O que mudou

O modo online estrito das versões anteriores forçava a sincronização MTVU
(WaitVU), reduzindo o paralelismo que o emulador usa no modo offline.
A V0.3 adiciona duas configurações de processamento por sala:

- **Desempenho (experimental)**: mantém a execução paralela normal da VU1,
  como no caminho offline. Os demais mecanismos do Netplay permanecem.
  Esta opção pode melhorar a velocidade, mas pode introduzir divergências.
- **Estrito (V0.2)**: mantém a sincronização MTVU original. Uso como comparação
  e alternativa se houver divergência no modo de desempenho.

Os dois jogadores usam obrigatoriamente a mesma opção, enviada pelo servidor
ao iniciar a sala. A detecção de divergência continua ativa: uma amostra
diferente encerra a partida. A comparação é parcial, portanto ainda é
necessário comparar as imagens, o placar e os eventos de uma partida inteira.
O buffer configurável e o diagnóstico de P1/P2 da V0.2 continuam disponíveis.

## Atualizar (precisa recompilar)

1. Encerre a partida e o servidor Python (Ctrl+C).
2. Extraia este ZIP na pasta principal EliteNetplay_v0.1, aceitando substituir
   arquivos. Não coloque BIOS, ISO, saves ou executáveis no repositório.
3. Abra CMD na pasta principal e envie somente os arquivos-fonte da atualização:

```cmd
git add pcsx2-wasm/Main.cpp pcsx2-wasm/CMakeLists.txt pcsx2-wasm/web/app.js pcsx2-wasm/web/elite-online.js pcsx2-wasm/web/elite-online.css netplay/server.py netplay/test_client.cjs netplay/test_relay.py netplay/test_browser.py .github/workflows/pages.yml docs/web-port/PERFORMANCE.md README-ELITE-V03.md
git commit -m "Elite Netplay V0.3 modo de desempenho"
git push
```

4. No GitHub, abra Actions > Build Elite Netplay > Run workflow, branch main.
5. Quando o workflow estiver verde, baixe o artefato Elite-Netplay-V0.3-Web.
   Renomeie a antiga web-build para web-build-v02 (backup) e extraia o novo
   artefato em uma pasta web-build. O index.html, pcsx2-wasm.js,
   pcsx2-wasm.wasm e pcsx2-wasm.data devem ficar diretamente em web-build.
   Não misture os arquivos compilados de versões diferentes.
6. Inicie o servidor Python e, se necessário, o túnel Cloudflare:

```cmd
set "PATH=C:\Users\Diego\AppData\Local\Programs\Python\Python313;%PATH%"
python netplay/server.py --root web-build --port 8080
```

Em outro CMD, se o túnel anterior estiver fechado:

```cmd
cloudflared.exe tunnel --url http://127.0.0.1:8080
```

7. O host usa http://localhost:8080/index.html?online=1; o convidado usa
   a URL HTTPS do túnel com /index.html?online=1. Ctrl+F5 nos dois.
   Confirme V0.3. Crie a sala com processamento Desempenho (experimental)
   e 12 quadros, para comparar com a V0.2. Se ficar rápido mas divergente,
   não use para campeonatos; refaça o teste no modo Estrito.

## Testes realizados

- Sintaxe JS e Python verificada.
- Sete testes de integração do relay, incluindo seleção do modo,
  propagação para ambos e parada após amostras divergentes.
- Dois clientes JS com núcleos simulados verificaram o modo escolhido
  e o transporte de comandos com latência simulada.
- A compilação WebAssembly V0.3 e o teste real de partida estão pendentes
  (não há SDK Emscripten funcional neste ambiente).
- Não foram feitas medições de FPS do núcleo novo. Não há garantia de
  desempenho nem de determinismo no modo experimental.
