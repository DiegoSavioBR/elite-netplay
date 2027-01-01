# Elite Netplay V0.4 — placar experimental

Derivacao do TabStationToo. Built on PCSX2, GPL-3.0-or-later.
Nao afiliado a Sony nem ao projeto PCSX2.

## Funcionalidades

- Mantem o modo Desempenho e o modo Estrito, buffer e diagnosticos da V0.3.
- Apelido por jogador na sala; nao e login nem identidade autenticada.
- Placar experimental Williams 2011: dois candidatos de 16 bits, RAM EE,
  0x005CDA1C (Casa) e 0x005CDA1E (Visitante). Ambos coincidiram nas dez
  capturas dos dois testes do usuario, inclusive nos resultados finais.
  Nao foi validado em outras ISOs, partidas com penaltis ou outros modos.
- O host indica qual controle joga pela Casa (P1 ou P2), e ativa a leitura
  depois de entrar em campo. Nao presume que Controle 1 seja Casa.
  Apenas valores validos e coincidentes dos dois clientes no mesmo quadro
  emulado aparecem no placar, aproximadamente a cada 30 quadros.
- Leitura opcional, sem gravar a memoria do jogo ou enviar a RAM.
  Se houver leituras diferentes, amostras invalidas ou falta de confirmacao,
  os numeros sao ocultados. O jogo continua normalmente.
- Nao ha deteccao de fim de partida, estatisticas, persistencia nem ranking
  nesta versao. Um cliente adulterado pode falsificar dados; concordancia
  entre clientes nao e uma prova antifraude.
- Nao se deve deixar a leitura ativa fora da partida: a fase do jogo ainda
  nao foi identificada. O host pode desativar antes de voltar ao menu e
  reativar numa nova partida (ou quando o mapeamento de lados mudar).

## Atualizar (precisa recompilar)

1. Encerre os CMDs do servidor Python e tunel Cloudflare (Ctrl+C).
2. Extraia este ZIP na pasta principal EliteNetplay_v0.1, aceitando substituir.
   A atualizacao pressupoe a V0.3 instalada. Nao copie BIOS, ISO ou saves ao Git.
3. Abra CMD na pasta principal e execute:

```cmd
git add pcsx2-wasm/Main.cpp pcsx2-wasm/EliteScore.h pcsx2-wasm/CMakeLists.txt pcsx2-wasm/web/app.js pcsx2-wasm/web/elite-online.js pcsx2-wasm/web/elite-online.css netplay/server.py netplay/test_client.cjs netplay/test_relay.py netplay/test_browser.py netplay/test_score.cpp netplay/diagnostico-fim/analisar_fim.py netplay/diagnostico-fim/Analisar_Fim.bat netplay/diagnostico-fim/LEIA-ME.txt .github/workflows/pages.yml docs/web-port/PERFORMANCE.md README-ELITE-V04.md
git commit -m "Elite Netplay V0.4 placar experimental"
git push
```

4. No GitHub, Actions > Build Elite Netplay > Run workflow, branch main.
5. Depois de sucesso, baixe Elite-Netplay-V0.4-Web. Renomeie a web-build
   antiga para web-build-v03 (backup). Extraia o novo artefato em web-build,
   sem misturar builds. index.html e pcsx2-wasm.wasm devem estar diretamente
   na web-build.
6. No CMD na pasta principal:

```cmd
set "PATH=C:\Users\Diego\AppData\Local\Programs\Python\Python313;%PATH%"
python netplay/server.py --root web-build --port 8080
```

Em outro CMD, para o amigo acessar:

```cmd
cloudflared.exe tunnel --url http://127.0.0.1:8080
```

7. Host: http://localhost:8080/index.html?online=1
   Convidado: URL HTTPS nova do tunel com /index.html?online=1.
   Ctrl+F5 nos dois. O protocolo 4 nao aceita servidor/cliente anterior.
8. Digitem seus apelidos, criem sala no modo Desempenho com 6 quadros
   (valor que funcionou no ultimo teste). Usem a mesma BIOS e ISO locais.
9. Ao iniciar a partida e ver o placar 0x0, o host seleciona o jogador
   que controla a Casa e clica Ativar leitura de placar. Compare a pagina
   com o jogo apos cada gol. Na tela de resultado, tire um print dos dois
   placares. Desative a leitura antes de retornar ao menu.
   Informe se a velocidade mudou ou se as leituras nao coincidem.

## Testar o encerramento (depois do placar online)

Use netplay/diagnostico-fim/LEIA-ME.txt. O teste offline gera somente
diagnostico_fim.txt, a partir de estados locais de duas partidas.
Ele nao prova por si so que um endereco detecta o fim; os candidatos
precisarao ser confirmados em outras partidas e jogos abandonados.
Nao adicione os .p2s ou diagnosticos ao Git.

## Verificacao desta atualizacao

- Teste nativo C++ dos offsets e empacotamento atomico (dados sinteticos).
- Oito testes de integracao do relay, incluindo concordancia de placar,
  divergencia sem interromper a partida, autorizacao do host e reativacao.
- Dois clientes JS simulados, com teste de nomes/lados/placar e regressao
  de transporte sob latencia artificial.
- Teste do scanner de fim em arquivos sinteticos; nao foram usados jogos.
- Compilacao WebAssembly, interface no navegador real e partida real
  ainda precisam ser validadas: SDK Emscripten e Chrome funcionais nao
  estavam disponiveis no ambiente. Nenhuma medicao real de FPS foi feita.
