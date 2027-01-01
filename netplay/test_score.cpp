// SPDX-License-Identifier: GPL-3.0-or-later
#include "../pcsx2-wasm/EliteScore.h"
#include <cassert>
#include <vector>
int main()
{
	using namespace EliteScore;
	std::vector<uint8_t> ram(Away + 2);
	auto expect = [&](unsigned frame, unsigned home, unsigned away) {
		const auto word = Sample(ram.data(), ram.size(), frame);
		assert((word >> 14) * Interval == frame);
		assert(((word >> 7) & 127) == home);
		assert((word & 127) == away);
	};
	expect(30, 0, 0);
	ram[Home] = 1;
	expect(60, 1, 0);
	ram[Away] = 2;
	expect(90, 1, 2);
	ram[Home + 1] = 1;
	expect(120, Invalid, Invalid);
	assert(Sample(ram.data(), Away + 1, 150) == ((5u << 14) | (127u << 7) | 127u));
	assert(Sample(nullptr, 0, 180) == ((6u << 14) | (127u << 7) | 127u));
	assert(!Sample(ram.data(), ram.size(), 0));
	assert(!Sample(ram.data(), ram.size(), 31));
	assert(!Sample(ram.data(), ram.size(), (MaxEpoch + 1) * Interval));
}
