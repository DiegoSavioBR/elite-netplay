// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include <cstddef>
#include <cstdint>

// Experimental, specific to the Williams 2011 disc tested by the room owner.
// Only the two candidate u16 fields are read; never write emulated memory.
namespace EliteScore
{
constexpr std::size_t Home = 0x005CDA1C;
constexpr std::size_t Away = 0x005CDA1E;
constexpr uint32_t Interval = 30;
constexpr uint32_t MaxEpoch = (1u << 18) - 1;
constexpr uint32_t Invalid = 127;

inline uint32_t Sample(const uint8_t* ram, std::size_t size, uint32_t frame)
{
	if (!frame || frame % Interval || frame / Interval > MaxEpoch)
		return 0;
	uint32_t home = Invalid, away = Invalid;
	if (ram && size >= Away + 2)
	{
		home = ram[Home] | (uint32_t(ram[Home + 1]) << 8);
		away = ram[Away] | (uint32_t(ram[Away + 1]) << 8);
		if (home > 99 || away > 99)
			home = away = Invalid;
	}
	// A single atomic 32-bit value ensures the frame and both scores are coherent.
	return ((frame / Interval) << 14) | (home << 7) | away;
}
} // namespace EliteScore
