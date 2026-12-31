# SPDX-License-Identifier: GPL-3.0-or-later
"""Protocol integration test; does not emulate a console."""
import asyncio
import unittest
from aiohttp.test_utils import TestClient, TestServer
from server import make_app, BUILD, LEAD

class RelayTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = TestClient(TestServer(make_app()))
        await self.client.start_server()
    async def asyncTearDown(self):
        await self.client.close()
    async def until(self, ws, kind):
        while True:
            m = await asyncio.wait_for(ws.receive_json(), 2)
            if m["t"] == kind:
                return m
    async def room(self):
        a = await self.client.ws_connect("/netplay")
        await a.send_json({"t":"create","protocol":1})
        room = await self.until(a, "room")
        b = await self.client.ws_connect("/netplay")
        await b.send_json({"t":"join","code":room["code"],"protocol":1})
        other = await self.until(b,"room")
        self.assertEqual((room["player"],other["player"]),(1,2))
        return a,b
    async def ready(self, a,b, mismatch=False):
        ready = {"t":"ready","disc":"1"*64,"bios":"2"*64,"size":4096,"build":BUILD}
        await a.send_json(ready)
        await self.until(a,"roster")
        await b.send_json({**ready, "bios": "3"*64 if mismatch else ready["bios"]})
    async def test_frames_wait_for_both(self):
        a,b = await self.room()
        await self.ready(a,b)
        self.assertEqual((await self.until(a,"start"))["lead"],LEAD)
        await self.until(b,"start")
        await a.send_json({"t":"input","f":0,"v":[255]*25})
        pending = asyncio.create_task(a.receive_json())
        done, _ = await asyncio.wait([pending], timeout=0.12)
        self.assertFalse(done)
        await b.send_json({"t":"input","f":0,"v":[7]*25})
        expected = {"t":"frame","f":0,"v":[255]*25+[7]*25}
        self.assertEqual(await asyncio.wait_for(pending,2),expected)
        self.assertEqual(await self.until(b,"frame"),expected)
        # Multiple frames must preserve order and both participants receive identical snapshots.
        for n in range(1,121):
            await a.send_json({"t":"input","f":n,"v":[n%256]*25})
            await b.send_json({"t":"input","f":n,"v":[0]*25})
            self.assertEqual(await self.until(a,"frame"),await self.until(b,"frame"))
        await a.send_json({"t":"hash","f":120,"h":42})
        await b.send_json({"t":"hash","f":120,"h":42})
        self.assertEqual((await self.until(a,"verified"))["f"],120)
        await self.until(b,"verified")
        await a.close()
        self.assertEqual((await self.until(b,"ended"))["t"],"ended")
        await b.close()
    async def test_refuses_different_files(self):
        a,b = await self.room()
        await self.ready(a,b,True)
        self.assertIn("diferentes",(await self.until(a,"ended"))["message"])
        self.assertIn("diferentes",(await self.until(b,"ended"))["message"])
        await a.close(); await b.close()
    async def test_rejects_out_of_order(self):
        a,b = await self.room()
        await self.ready(a,b)
        await self.until(a,"start"); await self.until(b,"start")
        await a.send_json({"t":"input","f":2,"v":[0]*25})
        self.assertIn("inválida",(await self.until(b,"ended"))["message"])
        await a.close(); await b.close()

if __name__ == "__main__":
    unittest.main()
