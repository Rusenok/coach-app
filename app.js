import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, onAuthStateChanged, updateProfile
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import {
  getFirestore, doc, setDoc, getDoc, collection, addDoc, query, where,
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
let isCoach = false;
let unsubs = [];

const $ = (id) => document.getElementById(id);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

// Стиснення фото в Base64 JPEG під ліміти Firestore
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
    ["workouts", "nutrition", "slots", "coach"].forEach((t) => {
      $(`tab-${t}`).classList.toggle("hidden", t !== target);
    });
    if (target === "coach" && isCoach) loadClientsList();
  });
});

// Auth
$("registerBtn").onclick = async () => {
  const name = $("nameInput").value.trim() || "Клієнт";
  const email = $("emailInput").value.trim();
  const pass = $("passwordInput").value;
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    await updateProfile(cred.user, { displayName: name });
    await setDoc(doc(db, "users", cred.user.uid), {
      name,
      email,
      role: email.toLowerCase() === COACH_EMAIL.toLowerCase() ? "coach" : "client"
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
  const profile = snap.exists() ? snap.data() : {
    name: user.displayName || user.email,
    email: user.email,
    role: user.email?.toLowerCase() === COACH_EMAIL.toLowerCase() ? "coach" : "client"
  };
  if (!snap.exists()) await setDoc(userRef, profile);

  isCoach = profile.role === "coach";
  $("authCard").classList.add("hidden");
  $("appMain").classList.remove("hidden");
  $("userBar").classList.remove("hidden");
  $("userLabel").textContent = `${profile.name} (${isCoach ? "Тренер" : "Клієнт"})`;
  $("coachTabBtn").classList.toggle("hidden", !isCoach);
  $("coachSlotCreator").classList.toggle("hidden", !isCoach);

  subscribeOwnData(user.uid);
  subscribeSlots();
});

function subscribeOwnData(uid) {
  const qW = query(collection(db, "workouts"), where("uid", "==", uid), orderBy("createdAt", "desc"));
  unsubs.push(onSnapshot(qW, (snap) => {
    $("workoutsList").innerHTML = snap.docs.map((d) => {
      const x = d.data();
      return `<div class="slot"><div><strong>${x.exercise}</strong> — ${x.weight} кг × ${x.reps}</div><span class="muted">${x.date || ""}</span></div>`;
    }).join("") || `<p class="muted">Записів ще немає.</p>`;
  }));

  const qM = query(collection(db, "meals"), where("uid", "==", uid), orderBy("createdAt", "desc"));
  unsubs.push(onSnapshot(qM, (snap) => {
    $("mealsList").innerHTML = snap.docs.map((d) => {
      const x = d.data();
      const img = x.photoBase64 ? `<img class="meal-img" src="${x.photoBase64}" alt="meal" />` : "";
      return `<div class="card"><strong>${x.title || "Прийом їжі"}</strong> — Б: ${x.p || 0}, Ж: ${x.f || 0}, В: ${x.c || 0}${img}</div>`;
    }).join("") || `<p class="muted">Прийомів їжі ще немає.</p>`;
  }));
}

$("addWorkoutBtn").onclick = async () => {
  if (!currentUser) return;
  await addDoc(collection(db, "workouts"), {
    uid: currentUser.uid,
    exercise: $("exName").value.trim(),
    weight: Number($("exWeight").value || 0),
    reps: Number($("exReps").value || 0),
    date: new Date().toISOString().slice(0, 10),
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
    photoBase64,
    createdAt: serverTimestamp()
  });
  $("mealTitle").value = "";
  $("mealPhoto").value = "";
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
  const qS = query(collection(db, "slots"), orderBy("date"), orderBy("time"));
  unsubs.push(onSnapshot(qS, (snap) => {
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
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
async function loadClientsList() {
  const snap = await getDocs(collection(db, "users"));
  const clients = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((u) => u.role !== "coach");
  $("clientSelect").innerHTML = clients.map((c) => `<option value="${c.id}">${c.name} (${c.email})</option>`).join("");
  if (clients.length) loadClientReport(clients[0].id);
  $("clientSelect").onchange = (e) => loadClientReport(e.target.value);
}

async function loadClientReport(uid) {
  const [wSnap, mSnap] = await Promise.all([
    getDocs(query(collection(db, "workouts"), where("uid", "==", uid), orderBy("createdAt", "desc"))),
    getDocs(query(collection(db, "meals"), where("uid", "==", uid), orderBy("createdAt", "desc")))
  ]);

  const wHtml = wSnap.docs.map((d) => {
    const x = d.data();
    return `<div class="slot"><strong>${x.exercise}</strong><span>${x.weight} кг × ${x.reps}</span></div>`;
  }).join("") || `<p class="muted">Немає тренувань.</p>`;

  const mHtml = mSnap.docs.map((d) => {
    const x = d.data();
    const img = x.photoBase64 ? `<img class="meal-img" src="${x.photoBase64}" alt="meal" />` : "";
    return `<div class="card"><strong>${x.title || "Їжа"}</strong> — Б:${x.p} Ж:${x.f} В:${x.c}${img}</div>`;
  }).join("") || `<p class="muted">Немає записів харчування.</p>`;

  $("clientReport").innerHTML = `<div><h4>Тренування</h4>${wHtml}</div><div><h4>Харчування</h4>${mHtml}</div>`;
}
