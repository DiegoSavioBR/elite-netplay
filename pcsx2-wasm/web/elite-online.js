// SPDX-License-Identifier: GPL-3.0-or-later
(() => {
	'use strict';
	const enabled = new URLSearchParams(location.search).get('online') === '1';
	const $ = id => document.getElementById(id);
	const neutral = () => Array(25).fill(0);
	let core, sock, room, player, ready = false, preparing = false, started = false, ended = false;
	let timer, fileTimer, sent = 0, received = 0, hashSent = 0, lead = 6, ping = null, buffer = [];
	let bootTime = 0, sawRunning = false, lastActivity = performance.now();
	const info = text => { $('elite-status').textContent = text; };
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
		$('elite-code').textContent = room || '—';
		$('elite-port').textContent = player ? 'Controle ' + player : '—';
		$('elite-delay').textContent = started ? lead + ' quadros' : '—';
	}
	function finish(reason) {
		if (ended) return;
		ended = true;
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
	function tick() {
		try {
			if (performance.now() - lastActivity > 15000) return finish('Sem resposta do servidor.');
			if (!started) return;
			flush();
			const state = core.state();
			if (state === 2) sawRunning = true;
			if (state === 4 || (sawRunning && state === 3) || (!sawRunning && performance.now() - bootTime > 120000))
				return finish('Emulador parou ou não iniciou.');
			const consumed = core.consumed();
			while (sent <= consumed + lead) sendInput(core.sample());
			const check = core.checkpoint();
			if (check && check.f > hashSent) {
				hashSent = check.f;
				send({t:'hash', f:check.f, h:check.h});
			}
			$('elite-frames').textContent = String(consumed);
			$('elite-link').textContent = ping === null ? '—' : ping + ' ms';
			$('elite-sync').textContent = core.waiting() ? 'Aguardando comandos' : sawRunning ? 'Em execução' : 'Iniciando';
		} catch (e) { finish(e.message); }
	}
	function handle(m) {
		lastActivity = performance.now();
		if (m.t === 'room') {
			room = m.code; player = m.player;
			info('Sala ' + room + '. Escolha a BIOS e o disco local; depois clique em Estou pronto.');
		} else if (m.t === 'roster' && !started) {
			$('elite-count').textContent = m.players + '/2 conectados · ' + m.ready + '/2 prontos';
		} else if (m.t === 'start') {
			if (!ready || started || m.lead < 2 || m.lead > 30) return finish('Início inválido.');
			lead = m.lead;
			if (!core.enable()) return finish('A versão compilada não aceita Netplay ou já iniciou.');
			started = true; bootTime = performance.now();
			for (let n = 0; n < lead; n++) sendInput(neutral());
			sendInput(core.sample());
			core.boot();
			info('Partida online iniciada. Clique na tela do emulador para jogar.');
		} else if (m.t === 'frame') {
			if (!started || m.f !== received++ || !Array.isArray(m.v) || m.v.length !== 50 || buffer.length >= 128 || m.v.some(v => !Number.isInteger(v) || v < 0 || v > 255))
				return finish('Sequência de quadros inválida.');
			buffer.push(m);
			flush();
		} else if (m.t === 'pong') {
			ping = Math.round(performance.now() - m.at);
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
				send({t:action, code, protocol:1});
				// Ping runs in the same channel as inputs.
				timer = setInterval(tick, 5);
				pingTimer = setInterval(() => {
					try { if (!ended) send({t:'ping', at:performance.now()}); } catch(e){finish(e.message);}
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
	$('elite-online-link').textContent = 'Modo offline';
	$('elite-online-link').href = location.pathname;
	$('elite-create').onclick = () => connect('create');
	$('elite-join').onclick = () => connect('join');
	$('elite-ready').onclick = prepare;
	$('elite-bios').onchange = async e => { if (e.target.files[0] && core) { try { await core.selectBios(e.target.files[0]); } catch(err){info(err.message);} } };
	$('elite-disc').onchange = async e => { if (e.target.files[0] && core) { try { await core.selectDisc(e.target.files[0]); } catch(err){info(err.message);} } };
	fileTimer = setInterval(() => { if (core && !ended) $('elite-files').textContent = core.fileStatus(); }, 250);
	$('elite-leave').onclick = () => { if (ended) location.reload(); else finish('Você saiu da sala.'); };
	$('elite-copy').onclick = async () => { if (room) { try {await navigator.clipboard.writeText(room); info('Código copiado: '+room);} catch {info('Copie o código: '+room);} } };
	$('elite-server').value = new URLSearchParams(location.search).get('relay') || '';
	info('Crie ou entre em uma sala. O jogo só inicia quando os dois estiverem prontos.');
	setButtons();
})();
