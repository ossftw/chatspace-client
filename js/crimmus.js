(() => {
    document.getElementById("ascii-christmas-tree")?.remove();

    const art = String.raw` 
        -+-
         A
        /=\               /\  /\    ___  _ __  _ __ __    __
      i/ O \i            /  \/  \  / _ \| '__|| '__|\ \  / /
      /=====\           / /\  /\ \|  __/| |   | |    \ \/ /
      /  i  \           \ \ \/ / / \___/|_|   |_|     \  /
    i/ O * O \i                                       / /
    /=========\        __  __                        /_/    _
    /  *   *  \        \ \/ /        /\  /\    __ _  ____  | |
  i/ O   i   O \i       \  /   __   /  \/  \  / _\`|/ ___\ |_|
  /=============\       /  \  |__| / /\  /\ \| (_| |\___ \  _
  /  O   i   O  \      /_/\_\      \ \ \/ / / \__,_|\____/ |_|
i/ *   O   O   * \i
/=================\
       |___|`;

    const container = document.createElement("div");
    container.id = "ascii-christmas-tree";

    Object.assign(container.style, {
        position: "fixed",
        right: "12px",
        bottom: "50px",
        zIndex: "999999",
        whiteSpace: "pre",
        fontFamily: "monospace",
        fontSize: "12px",
        lineHeight: "1",
        pointerEvents: "none",
        userSelect: "none"
    });

    const colors = [
        "#ff4545", "#55aaff", "#ffe45c",
        "#ff72c6", "#ffffff", "#bb77ff"
    ];

    const lights = [];

    [...art].forEach((char, index) => {
        if (char === "\n") {
            container.appendChild(document.createTextNode("\n"));
            return;
        }

        const span = document.createElement("span");
        span.textContent = char;

        // Tree branches
        if ("=/\\|_-".includes(char)) {
            span.style.color = "#269447";
        }
        // Trunk
        else if ("[]".includes(char)) {
            span.style.color = "#a56b36";
        }
        // Star
        else if (char === "A") {
            span.style.color = "#ffd700";
        }
        // Christmas lights
        else if ("Oi*".includes(char) && Math.random() < 0.8) {
            const color = colors[Math.floor(Math.random() * colors.length)];

            span.style.color = color;
            lights.push({ span, color });
        }
        // Background ASCII lettering
        else {
            span.style.color = "#269447";
        }

        container.appendChild(span);
    });

    document.body.appendChild(container);

    // Random, gentle light twinkling
    function twinkle() {
        const light = lights[Math.floor(Math.random() * lights.length)];

        if (light) {
            const dim = Math.random() < 0.3;
            light.span.style.color = dim ? "#46584b" : light.color;
        }

        setTimeout(twinkle, 250 + Math.random() * 1200);
    }

    twinkle();

    window.removeChristmasTree = () => container.remove();
})();