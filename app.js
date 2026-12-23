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

let selectedClient = null;
let clientWorkoutsCache = [];
let clientMealsCache = [];
let coachFilterMode = "all";
let coachDateFilter = "";

const $ = (id) => document.getElementById(id);
const todayStr = () => new Date().toISOString().slice(0, 10);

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

// Вкладки
document.querySelectorAll(".tabs button").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tabs button").forEach((b) => {
      b.classList.remove("active");
      b.classList.add("secondary");
    });
    btn.classList.add("active");
    btn.classList.remove("secondary");

    const target = btn.dataset.tab;
    ["workouts", "nutrition", "slots", "profile", "coach"].forEach((t) => {
      $(`tab-${t}`).classList.toggle("hidden", t !== target);
    });
    if (target === "coach" && isCoach) loadClientsCards();
  });
});

// Auth
$("registerBtn").onclick = async () => {
  const name = $("nameInput").value.trim() || "Клієнт";
  const email = $("emailInput").value.trim();
  const pass = $("passwordInput").value;
  const gender = $("genderInput").value;
  const height = $("heightInput").value ? Number($("heightInput").value) : null;
  const phone = $("phoneInput").value.trim();

  try {
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    await updateProfile(cred.user, { displayName: name });
    await setDoc(doc(db, "users", cred.user.uid), {
      name,
      email,
      gender,
      height,
      phone,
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
    await signInWithEmailAndPassword(auth, $("emailInput").value.trim(), $("passwordInput").value);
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

  subscribeOwnData(user.uid);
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
    $("workoutsList").innerHTML = snap.docs.map((d) => {
      const x = d.data();
      return `<div class="slot"><div><strong>${x.exercise}</strong> — ${x.weight} кг × ${x.reps}</div><div class="row"><span class="muted">${x.date || ""}</span><button class="secondary" onclick="deleteRecord('workouts','${d.id}')">×</button></div></div>`;
    }).join("") || `<p class="muted">Записів ще немає.</p>`;
  }));

  const qM = query(collection(db, "meals"), where("uid", "==", uid), orderBy("createdAt", "desc"));
  unsubs.push(onSnapshot(qM, (snap) => {
    let sumP = 0, sumF = 0, sumC = 0;
    const html = snap.docs.map((d) => {
      const x = d.data();
      sumP += Number(x.p || 0);
      sumF += Number(x.f || 0);
      sumC += Number(x.c || 0);
      const img = x.photoBase64 ? `<img class="meal-img" src="${x.photoBase64}" alt="meal" />` : "";
      return `<div class="card"><div class="row" style="justify-content:space-between;"><strong>${x.title || "Прийом їжі"}</strong><span class="muted">${x.date || ""}</span></div><div class="muted">Б: ${x.p || 0}, Ж: ${x.f || 0}, В: ${x.c || 0}</div>${img}</div>`;
    }).join("");
    const kcal = sumP * 4 + sumC * 4 + sumF * 9;
    $("mealsSummary").textContent = snap.size ? `Разом: Б ${sumP} г · Ж ${sumF} г · В ${sumC} г (~${kcal} ккал)` : "";
    $("mealsList").innerHTML = html || `<p class="muted">Прийомів їжі ще немає.</p>`;
  }));
}

$("addWorkoutBtn").onclick = async () => {
  if (!currentUser) return;
  const ex = $("exName").value.trim();
  if (!ex) return;
  await addDoc(collection(db, "workouts"), {
    uid: currentUser.uid,
    exercise: ex,
    weight: Number($("exWeight").value || 0),
    reps: Number($("exReps").value || 0),
    date: todayStr(),
    createdAt: serverTimestamp()
  });
  $("exName").value = "";
  $("exWeight").value = "";
  $("exReps").value = "";
};

$("addMealBtn").onclick = async () => {
  if (!currentUser) return;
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
    title: $("mealTitle").value.trim(),
    p: Number($("mealP").value || 0),
    f: Number($("mealF").value || 0),
    c: Number($("mealC").value || 0),
    date: todayStr(),
    photoBase64,
    createdAt: serverTimestamp()
  });
  $("mealTitle").value = "";
  $("mealP").value = "";
  $("mealF").value = "";
  $("mealC").value = "";
  $("mealPhoto").value = "";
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

// Панель тренера: картки клієнтів
async function loadClientsCards() {
  const snap = await getDocs(collection(db, "users"));
  const clients = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((u) => u.role !== "coach");

  $("clientsCards").innerHTML = clients.map((c) => {
    const active = selectedClient?.id === c.id ? "active" : "secondary";
    return `<button class="${active}" onclick="selectClient('${c.id}')">${c.name || c.email}</button>`;
  }).join("") || `<p class="muted">Клієнтів ще немає.</p>`;

  if (clients.length) {
    const targetId = selectedClient && clients.some((c) => c.id === selectedClient.id)
      ? selectedClient.id
      : clients[0].id;
    await selectClient(targetId);
  }
}

window.selectClient = async (uid) => {
  const userSnap = await getDoc(doc(db, "users", uid));
  if (!userSnap.exists()) return;
  selectedClient = { id: uid, ...userSnap.data() };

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

  const [wSnap, mSnap] = await Promise.all([
    getDocs(query(collection(db, "workouts"), where("uid", "==", uid), orderBy("createdAt", "desc"))),
    getDocs(query(collection(db, "meals"), where("uid", "==", uid), orderBy("createdAt", "desc")))
  ]);

  clientWorkoutsCache = wSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  clientMealsCache = mSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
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
  renderCoachReport();
}

$("filterAllBtn").onclick = () => setFilterMode("all");
$("filterWorkoutsBtn").onclick = () => setFilterMode("workouts");
$("filterMealsBtn").onclick = () => setFilterMode("meals");
$("clientDateFilter").onchange = (e) => { coachDateFilter = e.target.value; renderCoachReport(); };
$("clearDateFilterBtn").onclick = () => { coachDateFilter = ""; $("clientDateFilter").value = ""; renderCoachReport(); };

function renderCoachReport() {
  const wItems = coachDateFilter ? clientWorkoutsCache.filter((x) => x.date === coachDateFilter) : clientWorkoutsCache;
  const mItems = coachDateFilter ? clientMealsCache.filter((x) => x.date === coachDateFilter) : clientMealsCache;

  const wHtml = wItems.map((x) => `
    <div class="slot">
      <div><strong>${x.exercise}</strong> — ${x.weight} кг × ${x.reps}</div>
      <span class="muted">${x.date || ""}</span>
    </div>
  `).join("") || `<p class="muted">Немає тренувань.</p>`;

  let sumP = 0, sumF = 0, sumC = 0;
  const mHtml = mItems.map((x) => {
    sumP += Number(x.p || 0);
    sumF += Number(x.f || 0);
    sumC += Number(x.c || 0);
    const img = x.photoBase64 ? `<img class="meal-img" src="${x.photoBase64}" alt="meal" />` : "";
    return `<div class="card"><div class="row" style="justify-content:space-between;"><strong>${x.title || "Їжа"}</strong><span class="muted">${x.date || ""}</span></div><div class="muted">Б:${x.p || 0} Ж:${x.f || 0} В:${x.c || 0}</div>${img}</div>`;
  }).join("") || `<p class="muted">Немає записів харчування.</p>`;

  const kcal = sumP * 4 + sumC * 4 + sumF * 9;
  const workoutsCol = `<div><h4>Тренування (${wItems.length})</h4>${wHtml}</div>`;
  const mealsCol = `<div><h4>Харчування (${mItems.length})</h4><p class="muted">Разом: Б ${sumP} · Ж ${sumF} · В ${sumC} (~${kcal} ккал)</p>${mHtml}</div>`;

  if (coachFilterMode === "workouts") $("clientReport").innerHTML = workoutsCol;
  else if (coachFilterMode === "meals") $("clientReport").innerHTML = mealsCol;
  else $("clientReport").innerHTML = workoutsCol + mealsCol;
}
