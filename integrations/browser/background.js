"use strict";
chrome.action.onClicked.addListener(tab=>{if(tab.id)void chrome.tabs.create({url:chrome.runtime.getURL("runner.html")+"?tab="+tab.id});});
