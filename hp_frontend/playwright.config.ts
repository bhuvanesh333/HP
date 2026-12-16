import { defineConfig } from '@playwright/test';
export default defineConfig({
 testDir:'./e2e',fullyParallel:false,workers:1,timeout:30000,
 use:{baseURL:'http://127.0.0.1:4217',headless:true,viewport:{width:1440,height:1080},trace:'retain-on-failure',launchOptions:{executablePath:process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE']||undefined,args:['--autoplay-policy=no-user-gesture-required']}},
 webServer:[
  {command:'../hp_backend/.venv/bin/python -m uvicorn app.main:app --app-dir ../hp_backend --host 127.0.0.1 --port 8017',url:'http://127.0.0.1:8017/api/v1/health',env:{AUDIO_DIR:'../hp_backend/data/e2e-audio',PARTICIPANTS_DB:'../hp_backend/data/e2e-people.db',TREASURE_HUNT_DB:'../hp_backend/data/e2e-hunt.db',ADMIN_TOKEN:'browser-test-admin',CORS_ORIGINS:'http://127.0.0.1:4217',GROQ_API_KEY:'',ELEVENLABS_API_KEY:'',ELEVENLABS_VOICE_ID:''},reuseExistingServer:false},
  {command:'npm start -- --host 127.0.0.1 --port 4217',url:'http://127.0.0.1:4217',reuseExistingServer:false},
 ],
});
