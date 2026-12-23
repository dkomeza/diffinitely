// Runs in the page. Pointing at a name shows its popup; a click pins it.
(() => {
	const OPEN_MS = 120;
	const CLOSE_MS = 280;
	const popup = document.getElementById("popup");
	let active = null;
	let pinned = false;
	let opening;
	let closing;

	function show(name) {
		clearTimeout(closing);
		active?.classList.remove("active");
		active = name;
		name.classList.add("active");
		const close = document.createElement("button");
		close.className = "close";
		close.setAttribute("aria-label", "Close");
		close.textContent = "×";
		const content = document.getElementById(`popup-${name.dataset.popup}`);
		popup.replaceChildren(content.content.cloneNode(true), close);
		popup.hidden = false;
		const at = name.getClientRects()[0];
		const body = document.body.getBoundingClientRect();
		const left = Math.min(
			at.left - body.left - 20,
			body.width - popup.offsetWidth - 8,
		);
		popup.style.left = `${Math.max(8, left)}px`;
		popup.style.top = `${at.bottom - body.top + 5}px`;
	}

	function hide() {
		clearTimeout(opening);
		clearTimeout(closing);
		active?.classList.remove("active");
		active = null;
		pinned = false;
		popup.hidden = true;
	}

	document.addEventListener("pointerover", (e) => {
		if (e.pointerType === "touch" || pinned) return;
		clearTimeout(opening);
		const name = e.target.closest(".name");
		if (name !== null) {
			clearTimeout(closing);
			opening = setTimeout(() => show(name), OPEN_MS);
		} else if (e.target.closest("#popup") !== null) {
			clearTimeout(closing);
		} else if (active !== null) {
			clearTimeout(closing);
			closing = setTimeout(hide, CLOSE_MS);
		}
	});

	document.addEventListener("click", (e) => {
		const name = e.target.closest(".name");
		if (name !== null) {
			const wasPinned = pinned && active === name;
			hide();
			if (!wasPinned) {
				show(name);
				pinned = true;
			}
		} else if (
			e.target.closest("#popup") === null ||
			e.target.closest(".close")
		)
			hide();
		else pinned = true;
	});

	document.addEventListener("keydown", (e) => {
		if (e.key !== "Escape" || active === null) return;
		const name = active;
		hide();
		name.focus();
	});
})();
