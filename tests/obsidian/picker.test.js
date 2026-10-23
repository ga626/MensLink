"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),path=require("node:path");
const {execFile}=require("node:child_process"),{promisify}=require("node:util");
const run=promisify(execFile);
const {ComputerPicker}=require("../../integrations/obsidian/picker");
test("隐藏控制台启动仍显示真实选择窗口；取消后可以再次打开",{skip:process.platform!=="win32"},async()=>{
  const script=process.env.MENSLINK_PICKER_SCRIPT||path.resolve(__dirname,"../../integrations/obsidian/picker.ps1");
  const picker=new ComputerPicker(script,path.resolve(__dirname,"../fixtures/workbench"));
  for(let n=0;n<2;n++){
    const pending=picker.pick().then(()=>({resolved:true}),error=>({error:error.message}));
    try{
      const r=await run("powershell.exe",["-NoProfile","-File",path.join(__dirname,"picker-window.ps1"),"-TargetProcessId",String(picker.processId)],{windowsHide:true,encoding:"utf8",timeout:10000});
      const state=JSON.parse(r.stdout);assert.equal(state.found,true,"选择窗口未创建");assert.equal(state.visible,true,"选择窗口存在但被隐藏");
    }finally{picker.cancel();const result=await pending;assert.match(result.error,/已取消选择/);}
    assert.equal(picker.processId,undefined);
  }
});
