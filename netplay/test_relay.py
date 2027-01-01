# SPDX-License-Identifier: GPL-3.0-or-later
"""Protocol integration test; does not emulate a console."""
import asyncio
import unittest
from aiohttp.test_utils import TestClient, TestServer
from server import make_app, BUILD, LEAD, PROTOCOL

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
    async def room(self, lead=0, mode="strict"):
        a = await self.client.ws_connect("/netplay")
        await a.send_json({"t":"create","protocol":PROTOCOL,"lead":lead,"mode":mode,"name":"Diego"})
        room = await self.until(a, "room")
        b = await self.client.ws_connect("/netplay")
        await b.send_json({"t":"join","code":room["code"],"protocol":PROTOCOL,"name":"Amigo"})
        other = await self.until(b,"room")
        self.assertEqual((room["player"],other["player"]),(1,2))
        self.assertEqual((room["mode"],other["mode"]),(mode,mode))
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
    async def test_fast_mode_and_divergence_detection(self):
        a,b = await self.room(12, "fast")
        await self.ready(a,b)
        self.assertEqual((await self.until(a,"start"))["mode"],"fast")
        self.assertEqual((await self.until(b,"start"))["mode"],"fast")
        for f in range(120):
            await a.send_json({"t":"input","f":f,"v":[0]*25})
            await b.send_json({"t":"input","f":f,"v":[0]*25})
            self.assertEqual(await self.until(a,"frame"),await self.until(b,"frame"))
        await a.send_json({"t":"hash","f":120,"h":42})
        await b.send_json({"t":"hash","f":120,"h":43})
        self.assertIn("divergência",(await self.until(a,"ended"))["message"])
        await a.close(); await b.close()

    async def test_score_matching_mismatch_and_reset(self):
        a,b = await self.room(6, "fast")
        await self.ready(a,b)
        await self.until(a,"start"); await self.until(b,"start")
        await b.send_json({"t":"score_start","home":1})  # guest cannot activate
        await a.send_json({"t":"score_start","home":2})
        state=await self.until(a,"score_state")
        self.assertEqual(state["home"],2)
        self.assertEqual(state,await self.until(b,"score_state"))
        self.assertTrue(state["active"])
        gen=state["generation"]
        async def advance(start, end):
            for f in range(start,end):
                for ws in (a,b):
                    await ws.send_json({"t":"input","f":f,"v":[0]*25})
                self.assertEqual(await self.until(a,"frame"),await self.until(b,"frame"))
        async def score(ws,f,h,v,g=gen):
            await ws.send_json({"t":"score","generation":g,"f":f,"home":h,"away":v})
        await advance(0,30)
        await score(a,30,2,1)
        await score(b,30,2,1,g=gen-1)  # stale generation ignored
        pending=asyncio.create_task(a.receive_json())
        done,_=await asyncio.wait([pending], timeout=0.1)
        self.assertFalse(done)
        await score(b,30,2,1)
        result=await asyncio.wait_for(pending,2)
        self.assertEqual(result,{"t":"score_result","generation":gen,"f":30,"status":"matched","home":2,"away":1})
        self.assertEqual(result,await self.until(b,"score_result"))
        await advance(30,60)
        await score(a,60,2,2); await score(b,60,3,2)
        self.assertEqual((await self.until(a,"score_result"))["status"],"different")
        await self.until(b,"score_result")
        await advance(60,90)
        await score(a,90,127,127); await score(b,90,127,127)
        self.assertEqual((await self.until(a,"score_result"))["status"],"unavailable")
        await self.until(b,"score_result")
        await a.send_json({"t":"score_stop"})
        off=await self.until(a,"score_state"); await self.until(b,"score_state")
        self.assertFalse(off["active"])
        await a.send_json({"t":"score_start","home":1})
        on=await self.until(a,"score_state"); await self.until(b,"score_state")
        self.assertEqual(on["home"],1)
        self.assertGreater(on["generation"],gen)
        await advance(90,120)
        await score(a,120,0,0,g=on["generation"]); await score(b,120,0,0,g=on["generation"])
        self.assertEqual((await self.until(a,"score_result"))["home"],0)
        await self.until(b,"score_result")
        await a.close(); await b.close()

    async def test_manual_buffer(self):
        a,b = await self.room(16)
        await self.ready(a,b)
        msg=await self.until(a,"start")
        self.assertEqual(msg["lead"],16)
        self.assertEqual(msg["mode"],"strict")
        self.assertEqual((await self.until(b,"start"))["lead"],16)
        await a.close(); await b.close()

    async def test_auto_buffer_from_diagnostics(self):
        a,b = await self.room()
        d = {"t":"diag","rtt":1,"peak":1,"vps":None,"wait":None,
             "queue":None,"gap":None,"running":False}
        await a.send_json(d)
        self.assertEqual((await self.until(b,"diag"))["player"],1)
        await b.send_json({**d,"rtt":110,"peak":120})
        self.assertEqual((await self.until(a,"diag"))["peak"],120)
        await self.ready(a,b)
        self.assertGreaterEqual((await self.until(a,"start"))["lead"],10)
        self.assertGreaterEqual((await self.until(b,"start"))["lead"],10)
        await a.close(); await b.close()

    async def test_refuses_old_protocol(self):
        a = await self.client.ws_connect("/netplay")
        await a.send_json({"t":"create","protocol":1})
        self.assertIn("incompatível",(await self.until(a,"error"))["message"])
        await a.close()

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
