// Ronda 21, puntos 5.2 y 5.4: normalización de nombres y apellidos.
// Un solo lugar para las reglas, usado por la migración de usuarios
// existentes (schema_ronda21.js) y por el alta/edición (routes/users.js).

// MAYÚSCULAS (con tildes y Ñ correctas), sin espacios sobrantes al
// principio/final ni dobles en el medio.
function normalizePersonName(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().toLocaleUpperCase('es-AR');
}

// Nombre completo que se guarda en users.name (el campo que ya usan todas
// las consultas del sistema): "NOMBRE APELLIDO".
function buildFullName(firstName, lastName) {
  return [normalizePersonName(firstName), normalizePersonName(lastName)].filter(Boolean).join(' ');
}

// Clave de comparación para detectar duplicados "solo por formato": sin
// tildes, sin importar mayúsculas ni espacios. "Rocío  Nievas" y
// "ROCIO NIEVAS" dan la misma clave.
function personNameKey(value) {
  return normalizePersonName(value).normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Separación de un nombre completo existente en nombre + apellido, SOLO
// cuando no hay ambigüedad: exactamente dos palabras formadas por letras
// (se aceptan tildes, ñ, apóstrofo y guion, p.ej. "D'Angelo",
// "Pérez-Gil"). Cualquier otro caso (una sola palabra, tres o más,
// paréntesis, números, "de ejemplo"...) se devuelve ok:false para que se
// revise a mano: con tres palabras no hay forma segura de saber si es
// "María José | Pérez" o "Juan | Pérez García".
const NAME_WORD = /^[\p{L}][\p{L}'’-]*$/u;
function splitFullName(fullName) {
  const cleaned = String(fullName ?? '').replace(/\s+/g, ' ').trim();
  const words = cleaned ? cleaned.split(' ') : [];
  if (words.length === 2 && words.every((w) => NAME_WORD.test(w))) {
    const firstName = normalizePersonName(words[0]);
    const lastName = normalizePersonName(words[1]);
    return { ok: true, firstName, lastName, fullName: buildFullName(firstName, lastName) };
  }
  return { ok: false, reason: words.length === 2 ? 'caracteres no válidos' : `${words.length} palabra(s)` };
}

module.exports = { normalizePersonName, buildFullName, personNameKey, splitFullName };
