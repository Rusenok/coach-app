import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, onAuthStateChanged, updateProfile
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import {
  getFirestore, doc, setDoc, updateDoc, getDoc, collection, addDoc, query, where,
  orderBy, onSnapshot, runTransaction, deleteDoc, getDocs, serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

const COACH_EMAIL = "r0971217906@gmail.com";

const firebaseConfig = {
  apiKey: "AIzaSyC2hG8ndN0d5QlufTZ0nslYM5PFkJ5wEHY",
  authDomain: "coach-app-45afe.firebaseapp.com",
  projectId: "coach-app-45afe",
  storageBucket: "coach-app-45afe.firebasestorage.app",
  messagingSenderId: "419873409516",
  appId: "1:419873409516:web:53f6e8512869a72c1e98c9"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
let currentProfile = null;
let isCoach = false;
let unsubs = [];

let ownWorkoutsCache = [];
let ownMealsCache = [];
let ownMeasCache = [];
let activeWorkoutDate = todayStr();
let activeMealDate = todayStr();

let selectedClient = null;
let clientsListCache = [];
let clientWorkoutsCache = [];
let clientMealsCache = [];
let clientMeasCache = [];
let coachFilterMode = "all";
let coachDateFilter = "";

const $ = (id) => document.getElementById(id);

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDayLabel(dateStr) {
  if (!dateStr) return "Без дати";
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const names = ["Неділя", "Понеділок", "Вівторок", "Середа", "Четвер", "П'ятниця", "Субота"];
  return `${names[dt.getDay()]} · ${dateStr}`;
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

async function compressImage(file, maxSide = 720, quality = 0.65) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

// Перемикач Вхід / Реєстрація
function setAuthMode(mode) {
  const isLogin = mode === "login";
  $("loginForm").classList.toggle("hidden", !isLogin);
  $("registerForm").classList.toggle("hidden", isLogin);
  $("modeLoginBtn").className = isLogin ? "active" : "secondary";
  $("modeRegisterBtn").className = !isLogin ? "active" : "secondary";
  $("authMsg").textContent = "";
}

$("modeLoginBtn").onclick = () => setAuthMode("login");
$("modeRegisterBtn").onclick = () => setAuthMode("register");

// Дати
$("workoutDate").value = activeWorkoutDate;
$("mealDate").value = activeMealDate;
$("measDate").value = todayStr();
$("slotDate").value = todayStr();

$("workoutDate").onchange = (e) => {
  activeWorkoutDate = e.target.value || todayStr();
  renderOwnWorkouts();
};
$("workoutTodayBtn").onclick = () => {
  activeWorkoutDate = todayStr();
  $("workoutDate").value = activeWorkoutDate;
  renderOwnWorkouts();
};

$("mealDate").onchange = (e) => {
  activeMealDate = e.target.value || todayStr();
  renderOwnMeals();
};
$("mealTodayBtn").onclick = () => {
  activeMealDate = todayStr();
  $("mealDate").value = activeMealDate;
  renderOwnMeals();
};

function activateTab(target) {
  document.querySelectorAll(".tabs button[data-tab]").forEach((b) => {
    const active = b.dataset.tab === target;
    b.classList.toggle("active", active);
    b.classList.toggle("secondary", !active);
  });

  ["workouts", "nutrition", "measurements", "slots", "profile", "coach"].forEach((t) => {
    $(`tab-${t}`).classList.toggle("hidden", t !== target);
  });
  if (target === "coach" && isCoach) loadClientsCards();
}

document.querySelectorAll(".tabs button[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => activateTab(btn.dataset.tab));
});

// Auth
$("registerBtn").onclick = async () => {
  const email = $("regEmail").value.trim();
  const pass = $("regPassword").value;
  const fallbackName = email ? email.split("@")[0] : "Клієнт";

  try {
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    await updateProfile(cred.user, { displayName: fallbackName });
    await setDoc(doc(db, "users", cred.user.uid), {
      name: fallbackName,
      email,
      gender: "",
      height: null,
      phone: "",
      coachNotes: "",
      role: email.toLowerCase() === COACH_EMAIL.toLowerCase() ? "coach" : "client",
      createdAt: serverTimestamp()
    });
    $("authMsg").textContent = "Акаунт створено.";
  } catch (e) {
    $("authMsg").textContent = e.message;
  }
};

$("loginBtn").onclick = async () => {
  try {
    await signInWithEmailAndPassword(auth, $("loginEmail").value.trim(), $("loginPassword").value);
    $("authMsg").textContent = "";
  } catch (e) {
    $("authMsg").textContent = e.message;
  }
};

$("logoutBtn").onclick = () => signOut(auth);

onAuthStateChanged(auth, async (user) => {
  unsubs.forEach((u) => u());
  unsubs = [];
  currentUser = user;

  if (!user) {
    setAuthMode("login");
    $("authCard").classList.remove("hidden");
    $("appMain").classList.add("hidden");
    $("userBar").classList.add("hidden");
    return;
  }

  const userRef = doc(db, "users", user.uid);
  const snap = await getDoc(userRef);
  currentProfile = snap.exists() ? snap.data() : {
    name: user.displayName || user.email,
    email: user.email,
    gender: "",
    height: null,
    phone: "",
    coachNotes: "",
    role: user.email?.toLowerCase() === COACH_EMAIL.toLowerCase() ? "coach" : "client"
  };
  if (!snap.exists()) await setDoc(userRef, currentProfile);

  isCoach = currentProfile.role === "coach";
  $("authCard").classList.add("hidden");
  $("appMain").classList.remove("hidden");
  $("userBar").classList.remove("hidden");
  $("userLabel").textContent = `${currentProfile.name} (${isCoach ? "Тренер" : "Клієнт"})`;

  $("workoutsTabBtn").classList.toggle("hidden", isCoach);
  $("nutritionTabBtn").classList.toggle("hidden", isCoach);
  $("measurementsTabBtn").classList.toggle("hidden", isCoach);
  $("coachTabBtn").classList.toggle("hidden", !isCoach);
  $("coachSlotCreator").classList.toggle("hidden", !isCoach);

  fillProfileForm(currentProfile);

  const noteBanner = $("clientCoachNoteBanner");
  if (!isCoach && currentProfile.coachNotes) {
    $("clientCoachNoteText").textContent = currentProfile.coachNotes;
    noteBanner.classList.remove("hidden");
  } else {
    noteBanner.classList.add("hidden");
  }

  if (isCoach) {
    activateTab("coach");
  } else {
    activateTab("workouts");
    subscribeOwnData(user.uid);
  }
  subscribeSlots();
});

function fillProfileForm(p) {
  $("profName").value = p.name || "";
  $("profGender").value = p.gender || "";
  $("profHeight").value = p.height || "";
  $("profPhone").value = p.phone || "";
}

$("saveProfileBtn").onclick = async () => {
  if (!currentUser) return;
  const payload = {
    name: $("profName").value.trim() || currentProfile.name,
    gender: $("profGender").value,
    height: $("profHeight").value ? Number($("profHeight").value) : null,
    phone: $("profPhone").value.trim()
  };
  await updateDoc(doc(db, "users", currentUser.uid), payload);
  await updateProfile(currentUser, { displayName: payload.name });
  currentProfile = { ...currentProfile, ...payload };
  $("userLabel").textContent = `${currentProfile.name} (${isCoach ? "Тренер" : "Клієнт"})`;
  $("profMsg").textContent = "Анкета оновлена.";
};

function subscribeOwnData(uid) {
  const qW = query(collection(db, "workouts"), where("uid", "==", uid), orderBy("createdAt", "desc"));
  unsubs.push(onSnapshot(qW, (snap) => {
    ownWorkoutsCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderOwnWorkouts();
  }));

  const qM = query(collection(db, "meals"), where("uid", "==", uid), orderBy("createdAt", "desc"));
  unsubs.push(onSnapshot(qM, (snap) => {
    ownMealsCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderOwnMeals();
  }));

  const qMeas = query(collection(db, "measurements"), where("uid", "==", uid));
  unsubs.push(onSnapshot(qMeas, (snap) => {
    ownMeasCache = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.date || "").localeCompare(a.date || "") || ((b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)));
    renderOwnMeasurements();
  }));
}

function renderOwnWorkouts() {
  const items = ownWorkoutsCache.filter((x) => (x.date || todayStr()) === activeWorkoutDate);
  const lastTitle = items.find((x) => x.workoutTitle)?.workoutTitle || "";
  if (lastTitle && !$("workoutTitle").value) $("workoutTitle").value = lastTitle;

  const grouped = {};
  for (const x of items) {
    const key = x.exercise || "Вправа";
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(x);
  }

  $("workoutsSummary").textContent = `${formatDayLabel(activeWorkoutDate)}${lastTitle ? " · " + lastTitle : ""}`;

  const html = Object.entries(grouped).map(([ex, sets]) => {
    const setsHtml = sets.map((s, idx) => `
      <div class="slot">
        <div>#${idx + 1}: <strong>${s.weight} кг × ${s.reps}</strong></div>
        <button class="secondary" onclick="deleteRecord('workouts','${s.id}')">×</button>
      </div>
    `).join("");
    return `<div class="card"><h4 style="margin:0 0 8px;">${ex}</h4>${setsHtml}</div>`;
  }).join("");

  $("workoutsList").innerHTML = html || `<p class="muted">За цей день записів тренувань ще немає.</p>`;
}

function renderOwnMeals() {
  const items = ownMealsCache.filter((x) => (x.date || todayStr()) === activeMealDate);
  let sumP = 0, sumF = 0, sumC = 0;

  const html = items.map((x) => {
    sumP += Number(x.p || 0);
    sumF += Number(x.f || 0);
    sumC += Number(x.c || 0);
    const img = x.photoBase64 ? `<img class="meal-img" src="${x.photoBase64}" alt="meal" />` : "";
    const meta = [x.mealType, x.grams ? `${x.grams} г` : ""].filter(Boolean).join(" · ");
    return `
      <div class="card">
        <div class="row" style="justify-content:space-between;">
          <div><strong>${x.title || "Прийом їжі"}</strong>${meta ? ` <span class="muted">(${meta})</span>` : ""}</div>
          <button class="secondary" onclick="deleteRecord('meals','${x.id}')">×</button>
        </div>
        <div class="muted">Б: ${x.p || 0}, Ж: ${x.f || 0}, В: ${x.c || 0}</div>
        ${img}
      </div>
    `;
  }).join("");

  const kcal = sumP * 4 + sumC * 4 + sumF * 9;
  $("mealsSummary").textContent = `${formatDayLabel(activeMealDate)} · Разом: Б ${sumP} г · Ж ${sumF} г · В ${sumC} г (~${kcal} ккал)`;
  $("mealsList").innerHTML = html || `<p class="muted">За цей день прийомів їжі ще немає.</p>`;
}

function renderOwnMeasurements() {
  const html = ownMeasCache.map((x) => {
    const img = x.photoBase64 ? `<img class="meal-img" src="${x.photoBase64}" alt="physique" />` : "";
    const parts = [
      x.weight ? `Вага: ${x.weight} кг` : "",
      x.waist ? `Талія: ${x.waist} см` : "",
      x.chest ? `Груди: ${x.chest} см` : "",
      x.arm ? `Рука: ${x.arm} см` : ""
    ].filter(Boolean).join(" · ");

    return `
      <div class="card">
        <div class="row" style="justify-content:space-between; margin-bottom: 6px;">
          <strong>${formatDayLabel(x.date)}</strong>
          <button class="secondary" onclick="deleteRecord('measurements','${x.id}')">×</button>
        </div>
        <div class="muted">${parts || "Без числових замірів"}</div>
        ${x.note ? `<div class="muted" style="margin-top:4px;">Коментар: ${x.note}</div>` : ""}
        ${img}
      </div>
    `;
  }).join("");

  $("measurementsList").innerHTML = html || `<p class="muted">Замірів ще немає.</p>`;
}

$("addWorkoutBtn").onclick = async () => {
  if (!currentUser || isCoach) return;
  const ex = $("exName").value.trim();
  if (!ex) return;
  const date = $("workoutDate").value || todayStr();
  const workoutTitle = $("workoutTitle").value.trim();
  activeWorkoutDate = date;
  await addDoc(collection(db, "workouts"), {
    uid: currentUser.uid,
    workoutTitle,
    exercise: ex,
    weight: Number($("exWeight").value || 0),
    reps: Number($("exReps").value || 0),
    date,
    createdAt: serverTimestamp()
  });
  $("exWeight").value = "";
  $("exReps").value = "";
};

$("addMealBtn").onclick = async () => {
  if (!currentUser || isCoach) return;
  const date = $("mealDate").value || todayStr();
  activeMealDate = date;
  const file = $("mealPhoto").files[0];
  let photoBase64 = "";
  if (file) {
    photoBase64 = await compressImage(file);
    if (photoBase64.length > 750000) {
      alert("Фото надто велике навіть після стиснення. Обери інше.");
      return;
    }
  }
  await addDoc(collection(db, "meals"), {
    uid: currentUser.uid,
    mealType: $("mealType").value,
    title: $("mealTitle").value.trim(),
    grams: $("mealGrams").value ? Number($("mealGrams").value) : null,
    p: Number($("mealP").value || 0),
    f: Number($("mealF").value || 0),
    c: Number($("mealC").value || 0),
    date,
    photoBase64,
    createdAt: serverTimestamp()
  });
  $("mealTitle").value = "";
  $("mealGrams").value = "";
  $("mealP").value = "";
  $("mealF").value = "";
  $("mealC").value = "";
  $("mealPhoto").value = "";
};

$("addMeasBtn").onclick = async () => {
  if (!currentUser || isCoach) return;
  const btn = $("addMeasBtn");
  btn.disabled = true;

  try {
    const date = $("measDate").value || todayStr();
    const file = $("measPhoto").files[0];
    let photoBase64 = "";

    if (file) {
      photoBase64 = await compressImage(file, 720, 0.6);
      if (photoBase64.length > 750000) {
        photoBase64 = await compressImage(file, 540, 0.5);
      }
      if (photoBase64.length > 850000) {
        alert("Фото занадто важке навіть після стиснення. Спробуй інше або без фото.");
        return;
      }
    }

    await addDoc(collection(db, "measurements"), {
      uid: currentUser.uid,
      date,
      weight: $("measWeight").value ? Number($("measWeight").value) : null,
      waist: $("measWaist").value ? Number($("measWaist").value) : null,
      chest: $("measChest").value ? Number($("measChest").value) : null,
      arm: $("measArm").value ? Number($("measArm").value) : null,
      note: $("measNote").value.trim(),
      photoBase64,
      createdAt: serverTimestamp()
    });

    $("measWeight").value = "";
    $("measWaist").value = "";
    $("measChest").value = "";
    $("measArm").value = "";
    $("measNote").value = "";
    $("measPhoto").value = "";
  } catch (e) {
    console.error("addMeasBtn error:", e);
    alert("Помилка збереження заміру: " + (e?.message || e));
  } finally {
    btn.disabled = false;
  }
};

window.deleteRecord = async (colName, id) => {
  await deleteDoc(doc(db, colName, id));
  if (isCoach && selectedClient) selectClient(selectedClient.id);
};

// Слоти бронювання
$("addSlotBtn").onclick = async () => {
  if (!isCoach) return;
  const date = $("slotDate").value;
  const time = $("slotTime").value;
  if (!date || !time) return;
  await addDoc(collection(db, "slots"), {
    date, time, status: "free", clientId: null, clientName: null
  });
};

function subscribeSlots() {
  const qS = query(collection(db, "slots"), orderBy("date"));
  unsubs.push(onSnapshot(qS, (snap) => {
    const items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
    const visible = isCoach ? items : items.filter((s) => s.status === "free" || s.clientId === currentUser.uid);

    $("slotsList").innerHTML = visible.map((s) => {
      const statusText = s.status === "free"
        ? `<span class="muted">Вільне</span>`
        : `<strong>Зайнято: ${s.clientName || "Клієнт"}</strong>`;

      let actions = "";
      if (s.status === "free" && !isCoach) {
        actions = `<button class="ok" onclick="bookSlot('${s.id}')">Забронювати</button>`;
      } else if (s.status === "booked" && (s.clientId === currentUser.uid || isCoach)) {
        actions = `<button class="secondary" onclick="cancelSlot('${s.id}')">Скасувати</button>`;
      }
      if (isCoach) {
        actions += ` <button class="secondary" onclick="removeSlot('${s.id}')">Видалити</button>`;
      }
      return `<div class="slot"><div><strong>${s.date} ${s.time}</strong> — ${statusText}</div><div class="row">${actions}</div></div>`;
    }).join("") || `<p class="muted">Слотів поки немає.</p>`;
  }));
}

window.bookSlot = async (slotId) => {
  const ref = doc(db, "slots", slotId);
  const profileSnap = await getDoc(doc(db, "users", currentUser.uid));
  const clientName = profileSnap.data()?.name || currentUser.email;

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists() || snap.data().status !== "free") {
      throw new Error("Цей час уже зайняли.");
    }
    tx.update(ref, { status: "booked", clientId: currentUser.uid, clientName });
  }).catch((e) => alert(e.message));
};

window.cancelSlot = async (slotId) => {
  const ref = doc(db, "slots", slotId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const data = snap.data();
    if (!isCoach && data.clientId !== currentUser.uid) return;
    tx.update(ref, { status: "free", clientId: null, clientName: null });
  });
};

window.removeSlot = async (slotId) => {
  if (!isCoach) return;
  await deleteDoc(doc(db, "slots", slotId));
};

// Панель тренера
function renderClientsCardsButtons() {
  $("clientsCards").innerHTML = clientsListCache.map((c) => {
    const isSelected = selectedClient?.id === c.id;
    const cls = isSelected ? "active" : "secondary";
    return `<button type="button" data-client-id="${c.id}" class="${cls}" onclick="selectClient('${c.id}')">${c.name || c.email}</button>`;
  }).join("") || `<p class="muted">Клієнтів ще немає.</p>`;
}

async function loadClientsCards() {
  const snap = await getDocs(collection(db, "users"));
  clientsListCache = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((u) => u.role !== "coach");

  if (!clientsListCache.length) {
    renderClientsCardsButtons();
    return;
  }

  const targetId = selectedClient && clientsListCache.some((c) => c.id === selectedClient.id)
    ? selectedClient.id
    : clientsListCache[0].id;

  await selectClient(targetId);
}

window.selectClient = async (uid) => {
  const userSnap = await getDoc(doc(db, "users", uid));
  if (!userSnap.exists()) return;
  selectedClient = { id: uid, ...userSnap.data() };

  renderClientsCardsButtons();

  $("clientDetail").classList.remove("hidden");
  $("clientInfoCard").innerHTML = `
    <h4 style="margin:0 0 6px;">${selectedClient.name || "Без імені"}</h4>
    <div class="row" style="gap:18px;">
      <span class="muted">Пошта: <strong>${selectedClient.email || "—"}</strong></span>
      <span class="muted">Телефон: <strong>${selectedClient.phone || "—"}</strong></span>
      <span class="muted">Стать: <strong>${selectedClient.gender || "—"}</strong></span>
      <span class="muted">Зріст: <strong>${selectedClient.height ? selectedClient.height + " см" : "—"}</strong></span>
    </div>
  `;

  $("coachNoteInput").value = selectedClient.coachNotes || "";
  $("coachNoteMsg").textContent = "";

  const [wSnap, mSnap, measSnap] = await Promise.all([
    getDocs(query(collection(db, "workouts"), where("uid", "==", uid), orderBy("createdAt", "desc"))),
    getDocs(query(collection(db, "meals"), where("uid", "==", uid), orderBy("createdAt", "desc"))),
    getDocs(query(collection(db, "measurements"), where("uid", "==", uid))).catch(() => ({ docs: [] }))
  ]);

  clientWorkoutsCache = wSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  clientMealsCache = mSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  clientMeasCache = measSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.date || "").localeCompare(a.date || "") || ((b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)));

  renderCoachReport();
};

$("saveCoachNoteBtn").onclick = async () => {
  if (!isCoach || !selectedClient) return;
  const note = $("coachNoteInput").value.trim();
  await updateDoc(doc(db, "users", selectedClient.id), { coachNotes: note });
  selectedClient.coachNotes = note;
  $("coachNoteMsg").textContent = "Збережено.";
};

function setFilterMode(mode) {
  coachFilterMode = mode;
  $("filterAllBtn").className = mode === "all" ? "active" : "secondary";
  $("filterWorkoutsBtn").className = mode === "workouts" ? "active" : "secondary";
  $("filterMealsBtn").className = mode === "meals" ? "active" : "secondary";
  $("filterMeasBtn").className = mode === "measurements" ? "active" : "secondary";
  renderCoachReport();
}

$("filterAllBtn").onclick = () => setFilterMode("all");
$("filterWorkoutsBtn").onclick = () => setFilterMode("workouts");
$("filterMealsBtn").onclick = () => setFilterMode("meals");
$("filterMeasBtn").onclick = () => setFilterMode("measurements");
$("clientDateFilter").onchange = (e) => { coachDateFilter = e.target.value; renderCoachReport(); };
$("clearDateFilterBtn").onclick = () => { coachDateFilter = ""; $("clientDateFilter").value = ""; renderCoachReport(); };

function renderCoachReport() {
  const daysSet = new Set();
  clientWorkoutsCache.forEach((x) => daysSet.add(x.date || "Без дати"));
  clientMealsCache.forEach((x) => daysSet.add(x.date || "Без дати"));
  clientMeasCache.forEach((x) => daysSet.add(x.date || "Без дати"));

  let days = Array.from(daysSet).sort((a, b) => b.localeCompare(a));
  if (coachDateFilter) days = days.filter((d) => d === coachDateFilter);

  if (!days.length) {
    $("clientReport").innerHTML = `<p class="muted">Даних за обраний період немає.</p>`;
    return;
  }

  $("clientReport").innerHTML = days.map((day) => {
    const wItems = clientWorkoutsCache.filter((x) => (x.date || "Без дати") === day);
    const mItems = clientMealsCache.filter((x) => (x.date || "Без дати") === day);
    const measItems = clientMeasCache.filter((x) => (x.date || "Без дати") === day);

    const workoutTitle = wItems.find((x) => x.workoutTitle)?.workoutTitle || "Тренування";

    const groupedW = {};
    for (const x of wItems) {
      const key = x.exercise || "Вправа";
      if (!groupedW[key]) groupedW[key] = [];
      groupedW[key].push(x);
    }

    const wHtml = Object.entries(groupedW).map(([ex, sets]) => {
      const setsStr = sets.map((s) => `${s.weight}×${s.reps}`).join(", ");
      return `<div class="slot"><strong>${ex}</strong><span class="muted">${setsStr}</span></div>`;
    }).join("") || `<p class="muted">Тренувань немає.</p>`;

    let sumP = 0, sumF = 0, sumC = 0;
    const mHtml = mItems.map((x) => {
      sumP += Number(x.p || 0);
      sumF += Number(x.f || 0);
      sumC += Number(x.c || 0);
      const img = x.photoBase64 ? `<img class="meal-img" src="${x.photoBase64}" alt="meal" />` : "";
      const meta = [x.mealType, x.grams ? `${x.grams} г` : ""].filter(Boolean).join(" · ");
      return `
        <div class="card">
          <div class="row" style="justify-content:space-between;">
            <div><strong>${x.title || "Їжа"}</strong>${meta ? ` <span class="muted">(${meta})</span>` : ""}</div>
            <button class="secondary" onclick="deleteRecord('meals','${x.id}')">×</button>
          </div>
          <div class="muted">Б:${x.p || 0} Ж:${x.f || 0} В:${x.c || 0}</div>
          ${img}
        </div>`;
    }).join("") || `<p class="muted">Їжі немає.</p>`;

    const measHtml = measItems.map((x) => {
      const img = x.photoBase64 ? `<img class="meal-img" src="${x.photoBase64}" alt="physique" />` : "";
      const parts = [
        x.weight ? `Вага: ${x.weight} кг` : "",
        x.waist ? `Талія: ${x.waist} см` : "",
        x.chest ? `Груди: ${x.chest} см` : "",
        x.arm ? `Рука: ${x.arm} см` : ""
      ].filter(Boolean).join(" · ");
      return `
        <div class="card">
          <div class="row" style="justify-content:space-between;">
            <div>${parts || "Без числових замірів"}</div>
            <button class="secondary" onclick="deleteRecord('measurements','${x.id}')">×</button>
          </div>
          ${x.note ? `<div class="muted" style="margin-top:4px;">${x.note}</div>` : ""}
          ${img}
        </div>`;
    }).join("") || `<p class="muted">Замірів немає.</p>`;

    const kcal = sumP * 4 + sumC * 4 + sumF * 9;
    const wBlock = `<div><h4>${workoutTitle}</h4>${wHtml}</div>`;
    const mBlock = `<div><h4>Харчування</h4><p class="muted">Б ${sumP} · Ж ${sumF} · В ${sumC} (~${kcal} ккал)</p>${mHtml}</div>`;
    const measBlock = `<div><h4>Заміри</h4>${measHtml}</div>`;

    let body = "";
    if (coachFilterMode === "workouts") body = wBlock;
    else if (coachFilterMode === "meals") body = mBlock;
    else if (coachFilterMode === "measurements") body = measBlock;
    else body = `<div class="grid-2">${wBlock}${mBlock}</div><div style="margin-top:12px;">${measBlock}</div>`;

    return `<div class="card" style="margin-bottom: 12px;"><h3 style="margin:0 0 10px;">${formatDayLabel(day)}</h3>${body}</div>`;
  }).join("");
}
