const dot = document.getElementById("dot");
const statusEl = document.getElementById("status");
const portEl = document.getElementById("port");
const errEl = document.getElementById("err");
const btn = document.getElementById("reconnect");

function refresh() {
  chrome.runtime.sendMessage({ type: "status" }, (res) => {
    if (!res) return;
    dot.className = res.connected ? "dot on" : "dot";
    statusEl.textContent = res.connected ? `Connected (:${res.port})` : `Disconnected (:${res.port})`;
    portEl.value = res.port;
    errEl.textContent = res.connected ? "" : res.lastError || "Run: chrome-ctl bridge start";
  });
}

btn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "reconnect", port: Number(portEl.value) || 9333 }, () => {
    setTimeout(refresh, 400);
  });
});

refresh();
