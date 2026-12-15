const installButton = document.querySelector("#installApp");
const installDialog = document.querySelector("#installDialog");
const installInstructions = document.querySelector("#installInstructions");
const installSteps = document.querySelector("#installSteps");
let installPrompt;

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  installPrompt = event;
});

function showInstallGuide() {
  const isAppleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(navigator.userAgent);
  const steps = isAppleMobile
    ? [
      "Open this page in Safari.",
      "Tap Share, then choose Add to Home Screen.",
      "Tap Add to finish installing Klen."
    ]
    : isAndroid
      ? [
        "If the install prompt appears, tap Install. Otherwise, open Chrome's ⋮ menu.",
        "Choose Install app or Add to Home screen.",
        "Confirm Install to add Klen to your home screen."
      ]
      : [
        "Open this page in a supported browser over HTTPS.",
        "Choose Install app from the browser menu.",
        "Confirm to add Klen to your device."
      ];

  installInstructions.textContent = isAppleMobile
    ? "Add Klen to your iPhone or iPad home screen from Safari."
    : "Install Klen for a quick, app-like experience on your device.";
  installSteps.replaceChildren(...steps.map(step => {
    const item = document.createElement("li");
    item.textContent = step;
    return item;
  }));
  installDialog.showModal();
}

installButton.addEventListener("click", async () => {
  if (!installPrompt) {
    showInstallGuide();
    return;
  }

  const prompt = installPrompt;
  installPrompt = null;
  try {
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === "accepted") {
      installButton.hidden = true;
      return;
    }
  } catch (error) {
    console.error("Could not start the app installation prompt:", error);
  }
  showInstallGuide();
});

function hideInstallButtonIfInstalled() {
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches ||
    navigator.standalone === true ||
    /KlenAndroidApp/.test(navigator.userAgent);
  if (!isStandalone) return;
  installButton.hidden = true;
}

hideInstallButtonIfInstalled();

window.addEventListener("appinstalled", () => {
  installPrompt = null;
  installButton.hidden = true;
});

document.querySelector("#closeInstall").addEventListener("click", () => installDialog.close());
document.querySelector("#installDone").addEventListener("click", () => installDialog.close());

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js").catch(error => {
      console.error("Could not register the app's offline support:", error);
    });
  });
}
