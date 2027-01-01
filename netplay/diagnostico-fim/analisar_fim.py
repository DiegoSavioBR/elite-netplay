# SPDX-License-Identifier: GPL-3.0-or-later
"""Procura candidatos a indicador de fim de partida em estados locais."""
import argparse
import io
import re
import struct
import sys
import zipfile
import zlib
from pathlib import Path
import numpy as np
import zstandard as zstd

MAX_RAM = 128 * 1024 * 1024
NAME = re.compile(r"^([A-Za-z])_(\d+)_(jogo|pausa|intervalo|final|menu|abandono)\.p2s$", re.I)
CENTER = 0x005CDA1C
RADIUS = 0x10000
LIMIT = 100
TYPES = (("u8", "u1"), ("u16", "<u2"), ("u32", "<u4"))

def read_ram(path):
    with zipfile.ZipFile(path) as archive:
        info = archive.getinfo("eeMemory.bin")
        if info.flag_bits & 1 or not 0 < info.file_size <= MAX_RAM:
            raise ValueError("Tamanho de RAM invalido ou arquivo criptografado")
        if info.compress_type in (20, 93):  # ZIP Zstandard antigo e atual
            with path.open("rb") as raw:
                raw.seek(info.header_offset)
                header = raw.read(30)
                if len(header) != 30 or header[:4] != b"PK\x03\x04":
                    raise ValueError("Cabecalho ZIP invalido")
                filename_len, extra_len = struct.unpack_from("<HH", header, 26)
                raw.seek(filename_len + extra_len, 1)
                if not 0 < info.compress_size <= MAX_RAM + 1024 * 1024:
                    raise ValueError("Tamanho comprimido invalido")
                compressed = raw.read(info.compress_size)
            with zstd.ZstdDecompressor().stream_reader(io.BytesIO(compressed)) as reader:
                ram = reader.read(info.file_size + 1)
        else:
            with archive.open(info) as reader:
                ram = reader.read(info.file_size + 1)
        if len(ram) != info.file_size or zlib.crc32(ram) != info.CRC:
            raise ValueError("Estado incompleto ou corrompido")
        return ram


def parse(folder):
    files = []
    for path in folder.iterdir():
        match = NAME.fullmatch(path.name)
        if match:
            files.append((match[1].upper(), int(match[2]), match[3].lower(), path))
    files.sort(key=lambda x: (x[0], x[1]))
    if len({(f[0], f[1]) for f in files}) != len(files):
        raise ValueError("Cada partida precisa de numeros de ordem diferentes.")
    games = {f[0] for f in files}
    finals = [f for f in files if f[2] == "final"]
    others = [f for f in files if f[2] != "final"]
    required = {"jogo", "pausa", "intervalo", "menu"}
    if len(games) < 2 or len(files) > 40:
        raise ValueError("Use duas partidas diferentes (A e B), ate 40 capturas.")
    for game in games:
        if sum(f[0] == game for f in finals) < 2 or not required.issubset({f[2] for f in others if f[0] == game}):
            raise ValueError(f"Partida {game}: faltam capturas. Precisa de jogo, pausa, intervalo, menu e dois estados finais.")
    return finals, others


def scan(finals, others):
    baseline = read_ram(finals[0][3])
    ram_length = len(baseline)
    views = {label: np.frombuffer(baseline, dtype=dtype, count=ram_length // np.dtype(dtype).itemsize)
             for label,dtype in TYPES}
    masks = {label: np.ones(len(v), dtype=bool) for label,v in views.items()}
    for shot in finals[1:] + others:
        print("Comparando", shot[3].name, flush=True)
        ram = read_ram(shot[3])
        if len(ram) != ram_length:
            raise ValueError("Tamanho diferente de RAM entre estados.")
        for label,dtype in TYPES:
            current = np.frombuffer(ram, dtype=dtype, count=len(views[label]))
            if shot[2] == "final":
                masks[label] &= current == views[label]
            else:
                masks[label] &= current != views[label]
        del ram, current
    out = ["ELITE NETPLAY - CANDIDATOS A FIM DE PARTIDA", f"RAM EE: {ram_length} bytes",
           "Finais: " + ", ".join(f[3].name for f in finals),
           "Nao finais: " + ", ".join(f[3].name for f in others),
           "Criterio: mesmo valor em TODOS os finais, valor diferente em CADA nao-final.",
           "Candidatos, nao gatilhos comprovados. Valores podem coincidir por acaso.",
           "A lista prioriza enderecos perto do placar e valores pequenos.", ""]
    for label,dtype in TYPES:
        size = np.dtype(dtype).itemsize
        indexes = np.flatnonzero(masks[label])
        values = views[label][indexes]
        offsets = indexes * size
        near = np.abs(offsets.astype(np.int64) - CENTER) <= RADIUS
        small = values <= 255
        out.append(f"{label}: {len(indexes)} candidatos | perto do placar {int(near.sum())} | valor 0-255 {int(small.sum())}")
        # Bound the exported data: 100 nearby + 100 low-valued candidates elsewhere.
        nearby = np.flatnonzero(near)
        order = np.argsort(np.abs(offsets[nearby] - CENTER), kind="stable")[:LIMIT]
        nearby = nearby[order]
        elsewhere = np.flatnonzero(~near & small)[:LIMIT]
        for i in np.concatenate((nearby, elsewhere)):
            out.append(f"  0x{int(offsets[i]):08X} = {int(values[i])}" + (" (perto)" if near[i] else ""))
        out.append("")
    out.append("Somente offsets e valores candidatos. Nenhum estado, disco ou BIOS foi exportado.")
    return "\n".join(out) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, nargs="?", default=Path(__file__).resolve().parent)
    args = parser.parse_args()
    try:
        finals, others = parse(args.folder)
        output = args.folder / "diagnostico_fim.txt"
        print("Comparando", len(finals), "finais e", len(others), "nao finais.", flush=True)
        output.write_text(scan(finals, others), encoding="utf-8")
        print("Concluido. Envie somente diagnostico_fim.txt.")
    except Exception as exc:
        print("Erro:", exc, file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__":
    sys.exit(main())
