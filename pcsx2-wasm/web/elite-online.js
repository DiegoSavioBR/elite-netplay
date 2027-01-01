// SPDX-License-Identifier: GPL-3.0-or-later
(() => {
	'use strict';
	const enabled = new URLSearchParams(location.search).get('online') === '1';
	const $ = id => document.getElementById(id);
	const neutral = () => Array(25).fill(0);
	let core, sock, room, player, ready = false, preparing = false, started = false, ended = false;
	let timer, fileTimer, sent = 0, received = 0, hashSent = 0, lead = 6, ping = null, buffer = [];
	let bootTime = 0, sawRunning = false, lastActivity = performance.now();
	let requestedLead = 0, mode = "fast", pings = [], peerDiag = null, localDiag = null;
	let metricsAt = performance.now(), metricsFrames = 0, lastTick = null;
	let totalSamples = 0, waitingSamples = 0, maxGap = 0, renderAt = 0;
	let names = ['Jogador 1', 'Jogador 2'], scoreActive = false, scoreGeneration = 0;
	let scoreHome = 1, scoreFloor = 0, scoreSent = 0, scoreResultAt = 0, scoreVerified = 0;
	let scorePending = false;
	function scoreLabels() {
		setText('elite-score-home-name', names[scoreHome - 1] || 'Jogador ' + scoreHome);
		setText('elite-score-away-name', names[2 - scoreHome] || 'Jogador ' + (3 - scoreHome));
		setText('elite-score-p1-name', 'Controle 1 — ' + (names[0] || 'Jogador 1'));
		setText('elite-score-p2-name', 'Controle 2 — ' + (names[1] || 'Jogador 2'));
	}
	function clearScore(message) {
		setText('elite-score-home', '—');
		setText('elite-score-away', '—');
		setText('elite-score-status', message);
	}
	function scoreToggle() {
		if (player !== 1 || !started || !sawRunning || ended || scorePending) return;
		try {
			scorePending = true;
			send(scoreActive ? {t:'score_stop'} : {t:'score_start', home:Number($('elite-score-side').value)});
			setButtons();
		} catch(e) { scorePending = false; info(e.message); setButtons(); }
	}
	function reportScore(now, state) {
		if (!scoreActive || state !== 2) return;
		const word = core.scoreSample() >>> 0, f = (word >>> 14) * 30;
		if (f > scoreFloor && f > scoreSent && sock?.readyState === WebSocket.OPEN && sock.bufferedAmount <= 8192) {
			scoreSent = f;
			send({t:'score', generation:scoreGeneration, f, home:(word >>> 7) & 127, away:word & 127});
		}
		if (now - scoreResultAt > 3500)
			clearScore('Aguardando leituras coincidentes dos dois jogadores.');
	}
	const setText = (id, value) => { const el = $(id); if (el.textContent !== value) el.textContent = value; };
	const info = text => setText('elite-status', text);
	const send = obj => {
		if (!sock || sock.readyState !== WebSocket.OPEN || sock.bufferedAmount > 65536)
			throw new Error('Conexão indisponível ou congestionada.');
		sock.send(JSON.stringify(obj));
	};
	const sendInput = values => send({t:'input', f:sent++, v:values});
	const digest = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
	// Hash every byte of a large disc without allocating gigabytes in the browser.
	async function fileHash(file) {
		const chunk = 8 * 1024 * 1024;
		const blocks = new Uint8Array(Math.ceil(file.size / chunk) * 32);
		for (let i = 0; i < file.size; i += chunk) {
			blocks.set(await digest(await file.slice(i,i+chunk).arrayBuffer()), i/chunk*32);
			info('Verificando arquivo local… ' + Math.floor(Math.min(i+chunk,file.size)/file.size*100) + '%');
		}
		return hex(await digest(blocks));
	}
	function setButtons() {
		$('elite-create').disabled = !!sock || ended;
		$('elite-join').disabled = !!sock || ended;
		$('elite-ready').disabled = !room || ready || preparing || ended;
		$('elite-bios').disabled = $('elite-disc').disabled = ready || preparing || ended;
		$('elite-leave').disabled = !sock && !ended;
		$('elite-lead-choice').disabled = !!sock || ended;
		$('elite-mode-choice').disabled = !!sock || ended;
		$('elite-name').disabled = !!sock || ended;
		$('elite-score-side').disabled = player !== 1 || !started || scoreActive || scorePending || ended;
		$('elite-score-toggle').disabled = player !== 1 || !started || !sawRunning || scorePending || ended;
		setText('elite-score-toggle', scoreActive ? 'Desativar leitura' : 'Ativar leitura de placar');
		setText('elite-code', room || '—');
		setText('elite-port', player ? 'Controle ' + player : '—');
		setText('elite-mode-active', room ? (mode === 'fast' ? 'Desempenho (experimental)' : 'Estrito') : '—');
		setText('elite-delay', (started ? lead + ' quadros' : room ? (requestedLead ? requestedLead + ' quadros' : 'Auto') : '—'));
	}
	function finish(reason) {
		if (ended) return;
		ended = true;
		if (scoreActive) { try { core.scoreEnable(false); } catch {} }
		scoreActive = false;
		scorePending = false;
		clearScore('Sala encerrada. Nenhum resultado registrado.');
		clearInterval(timer); clearInterval(pingTimer); clearInterval(fileTimer);
		if (started) { try { core.stop(); } catch {} }
		if (sock) { try { if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({t:'leave'})); sock.close(); } catch {} }
		sock = null;
		info(reason + ' Recarregue a página para iniciar outro teste.');
		setButtons();
		$('elite-leave').disabled = false;
	}
	function flush() {
		while (buffer.length && core.push(buffer[0].f, buffer[0].v)) buffer.shift();
	}
	// Diagnostics use samples of the core's waiting flag, not full CPU profiling.
	function diagText(d) {
		if (!d) return 'Aguardando dados';
		const value = (v, unit) => v === null ? '—' : v + unit;
		return 'Ping ' + value(d.rtt, ' ms') + ' (pico recente ' + value(d.peak, ' ms') + ')' +
			' · ' + value(d.vps, ' quadros/s') + ' · Espera ' + value(d.wait, '%') +
			' · Fila ' + value(d.queue, '') + ' · Pausa JS ' + value(d.gap, ' ms');
	}
	function renderDiag() {
		setText('elite-diag-1', diagText(player === 1 ? localDiag : peerDiag));
		setText('elite-diag-2', diagText(player === 2 ? localDiag : peerDiag));
	}
	function report() {
		if (!room || ended) return;
		const now = performance.now();
		const running = started && core.state() === 2;
		const frames = started ? core.consumed() : 0;
		localDiag = {
			rtt: ping, peak: pings.length ? Math.max(...pings) : null,
			vps: running ? Math.min(1000, Math.max(0, Math.round((frames - metricsFrames) * 1000 / Math.max(1, now - metricsAt)))) : null,
			wait: running && totalSamples ? Math.round(waitingSamples * 100 / totalSamples) : null,
			queue: running ? Math.min(256, Math.max(0, received - frames)) : null,
			gap: running ? Math.min(30000, Math.round(maxGap)) : null,
			running
		};
		metricsAt = now; metricsFrames = frames;
		totalSamples = waitingSamples = maxGap = 0;
		send({t:'diag', ...localDiag});
		renderDiag();
	}
	function tick() {
		try {
			if (performance.now() - lastActivity > 15000) return finish('Sem resposta do servidor.');
			if (!started) return;
			flush();
			const state = core.state();
			if (state === 2 && !sawRunning) { sawRunning = true; setButtons(); }
			if (state === 4 || (sawRunning && state === 3) || (!sawRunning && performance.now() - bootTime > 120000))
				return finish('Emulador parou ou não iniciou.');
			const consumed = core.consumed();
			if (sent <= consumed + lead) {
				const sample = core.sample();
				while (sent <= consumed + lead) sendInput(sample);
			}
			const check = core.checkpoint();
			if (check && check.f > hashSent) {
				hashSent = check.f;
				send({t:'hash', f:check.f, h:check.h});
			}
			const now = performance.now(), waiting = core.waiting();
			if (state === 2) {
				totalSamples++;
				if (waiting) waitingSamples++;
				if (lastTick !== null) maxGap = Math.max(maxGap, now - lastTick);
			}
			lastTick = now;
			// Do not rewrite the DOM on the 5 ms input timer or on every frame.
			if (now - renderAt >= 250) {
				renderAt = now;
				reportScore(now, state);
				setText('elite-frames', String(consumed));
				setText('elite-sync', waiting ? 'Aguardando comandos' : sawRunning ? 'Em execução' : 'Iniciando');
			}
		} catch (e) { finish(e.message); }
	}
	function handle(m) {
		lastActivity = performance.now();
		if (m.t === 'room') {
			if (!['strict','fast'].includes(m.mode)) return finish('Modo da sala inválido.');
			room = m.code; player = m.player; requestedLead = m.requestedLead || 0; mode = m.mode;
			$('elite-mode-choice').value = mode;
			$('elite-lead-choice').value = String(requestedLead);
			info('Sala ' + room + '. Escolha a BIOS e o disco local; depois clique em Estou pronto.');
		} else if (m.t === 'roster' && !started) {
			$('elite-count').textContent = m.players + '/2 conectados · ' + m.ready + '/2 prontos';
			if (Array.isArray(m.names)) { names = m.names.map(String); scoreLabels(); }
		} else if (m.t === 'start') {
			if (!ready || started || m.mode !== mode || !Number.isInteger(m.lead) || m.lead < 2 || m.lead > 24) return finish('Início inválido.');
			lead = m.lead;
			if (!core.enable(mode)) return finish('A versão compilada não aceita Netplay ou já iniciou.');
			started = true; bootTime = performance.now();
			metricsAt = bootTime; metricsFrames = 0; lastTick = null;
			totalSamples = waitingSamples = maxGap = 0;
			for (let n = 0; n < lead; n++) sendInput(neutral());
			sendInput(core.sample());
			core.boot();
			info('Partida online iniciada. Clique na tela do emulador para jogar.');
		} else if (m.t === 'frame') {
			if (!started || m.f !== received++ || !Array.isArray(m.v) || m.v.length !== 50 || buffer.length >= 128 || m.v.some(v => !Number.isInteger(v) || v < 0 || v > 255))
				return finish('Sequência de quadros inválida.');
			buffer.push(m);
			flush();
			return;
		} else if (m.t === 'pong') {
			ping = Math.min(30000, Math.max(0, Math.round(performance.now() - m.at)));
			pings.push(ping); if (pings.length > 10) pings.shift();
			setText('elite-link', ping + ' ms');
			return;
		} else if (m.t === 'diag') {
			if (m.player !== player) { peerDiag = m; renderDiag(); }
			return;
		} else if (m.t === 'score_state') {
			if (!started || !Number.isInteger(m.generation) || m.generation <= scoreGeneration ||
				![1,2].includes(m.home) || typeof m.active !== 'boolean' || !Number.isInteger(m.floor)) return;
			scoreGeneration = m.generation;
			scoreActive = m.active;
			scoreHome = m.home;
			scorePending = false;
			scoreSent = scoreVerified = 0;
			scoreFloor = Math.max(m.floor, core.consumed());
			scoreResultAt = performance.now();
			$('elite-score-side').value = String(scoreHome);
			scoreLabels();
			core.scoreEnable(scoreActive);
			clearScore(scoreActive ? 'Aguardando primeira leitura coincidente.' : 'Leitura desativada. Nenhum resultado registrado.');
		} else if (m.t === 'score_result') {
			if (!scoreActive || m.generation !== scoreGeneration || !Number.isInteger(m.f) || m.f <= scoreVerified) return;
			scoreVerified = m.f;
			scoreResultAt = performance.now();
			if (m.status === 'matched' && [m.home,m.away].every(v => Number.isInteger(v) && v >= 0 && v <= 99)) {
				setText('elite-score-home', String(m.home));
				setText('elite-score-away', String(m.away));
				setText('elite-score-status', 'Leitura coincidente · não oficial');
			} else {
				clearScore(m.status === 'different' ? 'Leituras diferentes entre jogadores.' : 'Leitura indisponível.');
			}
			return;
		} else if (m.t === 'error' || m.t === 'ended') {
			finish(m.message || 'Sala encerrada.');
		} else if (m.t === 'verified') {
			$('elite-check').textContent = 'Amostra coincidente até quadro ' + m.f;
		}
		setButtons();
	}
	function connect(action) {
		const code = $('elite-invite').value.toUpperCase().trim();
		try {
			const fallback = (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/netplay';
			const url = new URL($('elite-server').value.trim() || fallback);
			if (!['ws:','wss:'].includes(url.protocol)) throw new Error('Use um endereço ws:// ou wss://.');
			if (location.protocol === 'https:' && url.protocol !== 'wss:') throw new Error('Em HTTPS, o servidor precisa ser wss://.');
			if (action === 'join' && !/^[A-Z0-9]{6}$/.test(code)) throw new Error('Digite o código de seis caracteres.');
			sock = new WebSocket(url);
			info('Conectando…');
			sock.onopen = () => {
				lastActivity = performance.now();
				send({t:action, code, protocol:4, name:$('elite-name').value.trim(), mode:$('elite-mode-choice').value, lead:Number($('elite-lead-choice').value || 0)});
				send({t:'ping', at:performance.now()});
				// Ping runs in the same channel as inputs.
				timer = setInterval(tick, 5);
				pingTimer = setInterval(() => {
					try { if (!ended) { send({t:'ping', at:performance.now()}); report(); } } catch(e){finish(e.message);}
					if (ended) clearInterval(pingTimer);
				},1000);
			};
			sock.onmessage = e => { try { handle(JSON.parse(e.data)); } catch (err) { finish(err.message); } };
			sock.onclose = () => finish('Conexão encerrada.');
			sock.onerror = () => finish('Não foi possível conectar ao servidor.');
			setButtons();
		} catch (e) { info(e.message); }
	}
	let pingTimer;
	async function prepare() {
		if (!core || preparing || ready || ended) return;
		preparing = true; setButtons();
		try {
			const files = core.files();
			core.unlock();
			const disc = await fileHash(files.disc);
			const bios = hex(await digest(files.bios));
			if (ended) return;
			if (!core.matches(files)) throw new Error('Arquivos alterados durante a preparação.');
			send({t:'ready', disc, bios, size:files.disc.size, build:files.build});
			ready = true;
			info('Pronto. Esperando o outro jogador com os mesmos arquivos.');
		} catch (e) { info(e.message); }
		finally { preparing = false; setButtons(); }
	}
	window.EliteOnline = {
		enabled,
		locked: () => enabled && (ready || preparing || started),
		allowBoot: () => !enabled || (started && !ended),
		bind: api => { core = api; },
		stop: () => { if (enabled && started && !ended) finish('Partida interrompida.'); },
	};
	if (!enabled) return;
	$('elite-panel').hidden = false;
	setText('elite-title', 'Elite • Netplay 1x1 — V0.4 experimental');
	$('elite-create').insertAdjacentHTML('beforebegin', '<label>Seu apelido<input id="elite-name" maxlength="24" placeholder="Seu nome na sala" autocomplete="nickname"></label>');
	$('elite-panel').insertAdjacentHTML('beforeend', `<section class="elite-scoreboard" aria-label="Placar experimental">
		<div class="elite-score-heading">Placar experimental <span>Williams 2011</span></div>
		<div class="elite-score-match">
			<div><span>Casa</span><strong id="elite-score-home-name">Jogador 1</strong></div>
			<div class="elite-score-value" aria-live="polite"><strong id="elite-score-home">—</strong><span>:</span><strong id="elite-score-away">—</strong></div>
			<div><span>Visitante</span><strong id="elite-score-away-name">Jogador 2</strong></div>
		</div>
		<p id="elite-score-status" role="status">Leitura desativada. Ative só durante a partida.</p>
		<div class="elite-score-controls">
			<label>Time da casa
				<select id="elite-score-side"><option value="1" id="elite-score-p1-name">Jogador 1</option><option value="2" id="elite-score-p2-name">Jogador 2</option></select>
			</label>
			<button type="button" id="elite-score-toggle">Ativar leitura de placar</button>
		</div>
		<p>O criador confirma quem controla a Casa e ativa ao entrar em campo, apenas na ISO Williams 2011 testada. Sem registro de estatísticas ou detecção de fim nesta versão.</p>
	</section>`);
	$('elite-score-side').value = '1';
	$('elite-score-toggle').onclick = scoreToggle;
	$('elite-create').insertAdjacentHTML('beforebegin', `<label>Buffer da nova sala
		<select id="elite-lead-choice">
		<option value="0">Auto (pela latência)</option>
		<option value="2">2 quadros</option><option value="4">4 quadros</option>
		<option value="6">6 quadros</option><option value="8">8 quadros</option>
		<option value="10">10 quadros</option><option value="12">12 quadros</option>
		<option value="16">16 quadros</option><option value="20">20 quadros</option>
		<option value="24">24 quadros</option>
		</select></label>`);
	$('elite-lead-choice').value = '0';
	$('elite-create').insertAdjacentHTML('beforebegin', `<label>Processamento da sala
		<select id="elite-mode-choice">
		<option value="fast">Desempenho (experimental)</option>
		<option value="strict">Estrito (V0.2)</option>
		</select></label>`);
	$('elite-mode-choice').value = 'fast';
	$('elite-panel').insertAdjacentHTML('beforeend', `<div class="elite-diagnostics">
		<div>Processamento: <strong id="elite-mode-active">—</strong></div>
		<div><strong>P1</strong> <span id="elite-diag-1">Aguardando dados</span></div>
		<div><strong>P2</strong> <span id="elite-diag-2">Aguardando dados</span></div>
		<p>Espera: amostras da fila vazia. Quadros/s: emulação, não FPS de vídeo. Pausa JS: maior intervalo do cliente no último segundo.</p>
		<button type="button" id="elite-copy-diag">Copiar diagnóstico</button>
		</div>`);
	$('elite-copy-diag').onclick = async () => {
		const reportText = 'Elite Netplay V0.4 | Sala ' + (room || '—') + ' | Buffer ' + $('elite-delay').textContent +
			' | Processamento ' + $('elite-mode-active').textContent + ' | Quadro ' + $('elite-frames').textContent + '\nP1: ' + $('elite-diag-1').textContent + '\nP2: ' + $('elite-diag-2').textContent;
		try { await navigator.clipboard.writeText(reportText); info('Diagnóstico copiado.'); }
		catch { info(reportText); }
	};
	$('elite-online-link').textContent = 'Modo offline';
	$('elite-online-link').href = location.pathname;
	$('elite-create').onclick = () => connect('create');
	$('elite-join').onclick = () => connect('join');
	$('elite-ready').onclick = prepare;
	$('elite-bios').onchange = async e => { if (e.target.files[0] && core) { try { await core.selectBios(e.target.files[0]); } catch(err){info(err.message);} } };
	$('elite-disc').onchange = async e => { if (e.target.files[0] && core) { try { await core.selectDisc(e.target.files[0]); } catch(err){info(err.message);} } };
	fileTimer = setInterval(() => { if (core && !ended) setText('elite-files', core.fileStatus()); }, 250);
	$('elite-leave').onclick = () => { if (ended) location.reload(); else finish('Você saiu da sala.'); };
	$('elite-copy').onclick = async () => { if (room) { try {await navigator.clipboard.writeText(room); info('Código copiado: '+room);} catch {info('Copie o código: '+room);} } };
	$('elite-server').value = new URLSearchParams(location.search).get('relay') || '';
	info('Crie ou entre em uma sala. O jogo só inicia quando os dois estiverem prontos.');
	setButtons();
})();
