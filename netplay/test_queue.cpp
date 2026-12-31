// SPDX-License-Identifier: GPL-3.0-or-later
#include "../pcsx2-wasm/NetplayQueue.h"
#include <cassert>
#include <thread>
int main()
{
	NetplayQueue q;
	NetplayQueue::Frame sample{}, out{};
	assert(!q.Pop(out));
	assert(!q.Push(1, sample.data()));
	for (uint32_t n=0; n<NetplayQueue::Capacity; ++n) assert(q.Push(n,sample.data()));
	assert(!q.Push(NetplayQueue::Capacity,sample.data()));
	for (uint32_t n=0;n<NetplayQueue::Capacity;++n) assert(q.Pop(out));
	assert(q.Consumed()==NetplayQueue::Capacity && !q.Pop(out));
	q.Reset();
	std::thread producer([&]{
		for (uint32_t n=0;n<100000;++n){
			sample.fill(static_cast<uint8_t>(n));
			while(!q.Push(n,sample.data())) std::this_thread::yield();
		}
	});
	for(uint32_t n=0;n<100000;++n){
		while(!q.Pop(out)) std::this_thread::yield();
		for(auto v:out) assert(v==static_cast<uint8_t>(n));
	}
	producer.join();
	assert(q.Consumed()==100000);
}
