"use strict";
const {execFile} = require("node:child_process");

class ComputerPicker {
  constructor(script, initialDirectory) { this.script=script;this.initialDirectory=initialDirectory;this.child=null; }
  pick() {
    if(this.child) return Promise.reject(Error("选择窗口已经打开。"));
    return new Promise((resolve,reject)=>{
      let cancelled=false,launchTimer,readyText="",launchFailed=false;
      const args=["-NoProfile","-STA","-ExecutionPolicy","Bypass","-File",this.script];
      if(this.initialDirectory)args.push("-InitialDirectory",this.initialDirectory);
      const child=execFile("powershell.exe",args,{windowsHide:true,encoding:"utf8",timeout:300000,maxBuffer:512*1024},(error,stdout)=>{
        clearTimeout(launchTimer);if(this.child===child){this.child=null;this.cancelCurrent=null;}
        if(cancelled){reject(Error("已取消选择，可以重新选择资料。"));return;}
        if(launchFailed){reject(Error("选择窗口未能及时打开，请重试或从资源管理器拖入。"));return;}
        if(error){reject(Error(error.killed?"选择已超时，请重新选择。":"选择窗口未能完成，请重试或拖入资料。"));return;}
        try { const value=JSON.parse(stdout.replace(/^\uFEFF/,"").trim());if(!Array.isArray(value.items)||value.items.length>100)throw Error("每批最多选择 100 项。");resolve(value.items); }
        catch(err){reject(err);}
      });
      this.child=child;this.cancelCurrent=()=>{cancelled=true;child.kill();};
      launchTimer=setTimeout(()=>{launchFailed=true;child.kill();},12000);
      child.stderr.on("data",data=>{readyText+=data;if(readyText.includes("MENSLINK_PICKER_READY"))clearTimeout(launchTimer);readyText=readyText.slice(-1024);});
    });
  }
  cancel() { this.cancelCurrent?.(); }
  get processId() { return this.child?.pid; }
}
module.exports={ComputerPicker};
