// SPDX-License-Identifier: GPL-3.0-or-later
// Single producer (browser), single consumer (emulator CPU). Values are complete pad snapshots.
#pragma once
#include <array>
#include <atomic>
#include <cstdint>
#include <algorithm>

class NetplayQueue
{
public:
	static constexpr uint32_t Inputs = 25, Ports = 2, Capacity = 128;
	using Frame = std::array<uint8_t, Inputs * Ports>;

	void Reset()
	{
		read.store(0, std::memory_order_relaxed);
		write.store(0, std::memory_order_relaxed);
	}
	bool Push(uint32_t frame, const uint8_t* values)
	{
		const uint32_t w = write.load(std::memory_order_relaxed);
		if (frame != w || w - read.load(std::memory_order_acquire) >= Capacity)
			return false;
		std::copy_n(values, Frame{}.size(), frames[w % Capacity].begin());
		write.store(w + 1, std::memory_order_release);
		return true;
	}
	bool Pop(Frame& frame)
	{
		const uint32_t r = read.load(std::memory_order_relaxed);
		if (r == write.load(std::memory_order_acquire))
			return false;
		frame = frames[r % Capacity];
		read.store(r + 1, std::memory_order_release);
		return true;
	}
	uint32_t Consumed() const { return read.load(std::memory_order_acquire); }
	std::atomic<uint32_t> write{0};
private:
	std::atomic<uint32_t> read{0};
	std::array<Frame, Capacity> frames{};
};
