if (typeof window.studio?.bootstrap === "function") {
  const launch = document.getElementById("studio-launch");
  const studio = document.querySelector(".app-shell");
  launch.hidden = true;
  studio.hidden = false;
  import("./studio.js").catch((error) => {
    console.error("Wonderworks could not initialize", error);
    studio.hidden = true;
    document.getElementById("studio-launch-title").textContent = "Wonderworks could not start";
    document.getElementById("studio-launch-help").textContent = "Close this window and reopen Launch Car Demo.command from Finder.";
    launch.hidden = false;
  });
}
