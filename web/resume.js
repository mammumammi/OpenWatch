const fileInput = document.getElementById("resume");
const upload = document.getElementById("upload");
const status = document.getElementById("scan");

async function readPdf(bytes) {
  const pdf = await import("/vendor/pdf.min.mjs");
  pdf.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
  const task = pdf.getDocument({data: bytes, isEvalSupported: false, useWorkerFetch: false});
  try {
    const document = await task.promise;
    const pages = [];
    for (let i = 1; i <= Math.min(document.numPages, 10); i++) {
      const page = await document.getPage(i);
      const content = await page.getTextContent();
      pages.push(content.items.map(item => item.str).join(" "));
    }
    return pages.join(" ");
  } finally {
    await task.destroy();
  }
}

async function readDocx(bytes) {
  const {unzipSync, strFromU8} = await import("/vendor/browser.js");
  const path = "word/document.xml";
  const archive = unzipSync(bytes, {
    filter: entry => entry.name === path && entry.originalSize < 8_000_000
  });
  if (!archive[path]) throw new Error("Invalid document");
  const xml = new DOMParser().parseFromString(strFromU8(archive[path]), "application/xml");
  for (const tag of ["tab", "br", "cr"]) {
    for (const separator of Array.from(xml.getElementsByTagNameNS("*", tag))) {
      separator.replaceWith(xml.createTextNode(" "));
    }
  }
  return Array.from(xml.getElementsByTagNameNS("*", "p"), node => node.textContent).join(" ");
}

function detectSkills(text, languages) {
  const vocabulary = [...languages, "React", "Node.js", "Next.js", "Vue", "Angular",
    "Svelte", "CSS", "HTML", "Tailwind", "Django", "Flask", "FastAPI", "Spring",
    "SQL", "PostgreSQL", "MongoDB", "Redis", "Docker", "Kubernetes", "GraphQL",
    "AWS", "Testing", "Jest", "Pytest", "PyTorch", "TensorFlow", "C++", "C#", "Swift",
    "Kotlin", "Flutter", "Dart", "PHP", "Linux", "Figma", "Accessibility"];
  const words = text.toLowerCase().match(/[a-z0-9+#]+/g) || [];
  const normalized = new Set(words);
  return vocabulary.filter(skill => {
    if (skill === "Go") return normalized.has("golang") || /\bGo\b/.test(text);
    if (skill.endsWith(".js")) return text.toLowerCase().includes(skill.toLowerCase()) ||
      normalized.has(skill.toLowerCase().replace(".", ""));
    return normalized.has(skill.toLowerCase());
  });
}

upload.onclick = () => fileInput.click();
fileInput.onchange = async () => {
  const file = fileInput.files[0];
  if (!file) return;
  fileInput.value = "";
  if (file.size > 5_000_000) {
    status.textContent = "Choose a file smaller than 5 MB.";
    return;
  }
  upload.disabled = true;
  status.textContent = "Scanning locally…";
  try {
    const extension = file.name.split(".").pop().toLowerCase();
    const bytes = new Uint8Array(await file.arrayBuffer());
    let text;
    if (extension === "pdf") text = await readPdf(bytes);
    else if (extension === "docx") text = await readDocx(bytes);
    else if (extension === "txt") text = new TextDecoder().decode(bytes);
    else throw new Error("Unsupported type");
    const languages = Array.from(document.getElementById("language").options, option => option.value);
    const skills = detectSkills(text, languages);
    if (!skills.length) {
      status.textContent = "No skills recognized. Use a text-based résumé or enter skills manually.";
      return;
    }
    document.getElementById("discover").click();
    const language = skills.find(skill => languages.includes(skill));
    if (language) document.getElementById("language").value = language;
    document.getElementById("skills").value = skills.join(", ");
    status.textContent = "Detected " + skills.length + " skills. Review preferences and select Find matches.";
    document.getElementById("skills").focus({preventScroll: true});
  } catch {
    status.textContent = "Unable to read this file. Try an unlocked PDF, DOCX or TXT.";
  } finally {
    upload.disabled = false;
  }
};
