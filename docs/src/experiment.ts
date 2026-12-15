export {};
const buttons = document.querySelectorAll<HTMLButtonElement>("[data-value]");
const why = document.querySelector<HTMLElement>("#why")!;
const caught = why.textContent;
for (const button of buttons)
  button.addEventListener("click", () => {
    const input = Number(button.dataset.value);
    const missed = input > 100;
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
    document.querySelector(".assertion em")!.textContent = String(input);
    document.querySelector("#old")!.textContent = missed ? "✓ PASS" : "× FAIL";
    document.querySelector("#outcome")!.textContent = missed ? "◍ survived" : "● detected";
    document.querySelector(".result")!.classList.toggle("missed", missed);
    why.textContent = missed ? why.dataset.missed! : caught;
  });
