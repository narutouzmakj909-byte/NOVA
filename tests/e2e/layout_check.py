import asyncio, json
from playwright.async_api import async_playwright
CASES=[("portrait-390x844",390,844,True),("portrait-360x740",360,740,True),("landscape-844x390",844,390,True),("desktop-1280x800",1280,800,False)]
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path="/opt/pw-browsers/chromium-1243/chrome-linux64/chrome",args=["--no-sandbox"])
        for name,w,h,mob in CASES:
            ctx=await b.new_context(viewport={"width":w,"height":h},device_scale_factor=2,is_mobile=mob,has_touch=mob)
            pg=await ctx.new_page(); errs=[]
            pg.on("pageerror",lambda e:errs.append(str(e)[:150]))
            await pg.goto("http://localhost:5071/index.html",wait_until="load"); await pg.wait_for_timeout(2500)
            before=await pg.evaluate("document.body.className+'|'+document.getElementById('coreStage').dataset.state+'|'+(document.getElementById('coreStage').dataset.avatarState||'')")
            await pg.evaluate("document.body.classList.add('avatar-live')"); await pg.wait_for_timeout(300)
            r=await pg.evaluate("""()=>{const L=document.getElementById('avatarLayer'),q=s=>document.querySelector(s),R=e=>{const r=e.getBoundingClientRect();return [Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)]};
              const hit=(e)=>{const r=e.getBoundingClientRect();const t=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return t===e||e.contains(t)};
              const ins=NOVA2.measureInsets();
              return {viewport:[innerWidth,innerHeight],layer:R(L),layerVisible:getComputedStyle(L).visibility,layerPointerEvents:getComputedStyle(L).pointerEvents,
               orbDisplay:getComputedStyle(q('#coreStage #orb')).display,menuClickable:hit(q('#menuBtn')),micClickable:hit(q('#micBtn')),panelClickable:hit(q('#nova2Panel>summary')),
               insetsPx:ins,insetFrac:[+(ins.top/L.clientHeight).toFixed(3),+(ins.bottom/L.clientHeight).toFixed(3)],voiceViewClass:document.body.classList.contains('nova-voice-view')}}""")
            # touch/click on the avatar area (centre of screen) must change nothing
            await pg.mouse.click(w//2,h//2); 
            if mob: await pg.touchscreen.tap(w//2,h//2)
            await pg.wait_for_timeout(300)
            after=await pg.evaluate("document.body.className+'|'+document.getElementById('coreStage').dataset.state+'|'+(document.getElementById('coreStage').dataset.avatarState||'')")
            r["classesBefore"]=before; r["afterTap"]=after.replace("avatar-live","").strip(); r["errors"]=errs
            # live-switch to another view: layer must hide
            await pg.evaluate("document.getElementById('menuBtn').click()"); await pg.wait_for_timeout(300)
            await pg.screenshot(path=f"/home/claude/layout_{name}.png")
            print(name,json.dumps(r)); await ctx.close()
        await b.close()
asyncio.run(main())
