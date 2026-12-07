export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function expect(condition, message) {
  if (!condition) throw new ApiError(400, message);
}

function inRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value, max) {
  return typeof value === 'string' && value.length <= max;
}

export async function readBody(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, 'Send a JSON request.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 524288) {
      request.resume();
      throw new ApiError(413, 'This request is too large.');
    }
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'The JSON request could not be read.');
  }
  expect(isRecord(data), 'Send a JSON object.');
  return data;
}

export function credentials({ email, password }) {
  expect(isText(email, 254) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email.trim()), 'Enter a valid email address.');
  expect(isText(password, 128) && password.length >= 12, 'Use a password between 12 and 128 characters.');
  return { email: email.trim().toLowerCase(), password };
}

export function consent(value) {
  expect(value === true, 'Confirm consent to save this data to your account.');
}

export function validateProfile(profile) {
  if (profile === null) return null;
  expect(isRecord(profile), 'Enter a fitness profile.');
  const { age, sex, height, weight, goalWeight, experience, goal, frequency, activity, diet } = profile;
  expect(inRange(age, 18, 100) && Number.isInteger(age), 'Enter an adult age from 18 to 100.');
  expect(['male', 'female', ''].includes(sex), 'Select a valid calculator input for sex.');
  expect(inRange(height, 100, 250) && inRange(weight, 30, 350), 'Enter height and weight in the supported metric range.');
  expect(goalWeight === null || inRange(goalWeight, 30, 350), 'Enter a valid goal weight.');
  expect(['beginner', 'intermediate', 'advanced'].includes(experience), 'Select a training experience level.');
  expect(['maintain', 'lose', 'gain', 'strength', 'muscle', 'fitness'].includes(goal), 'Select a fitness goal.');
  expect(inRange(frequency, 0, 7) && Number.isInteger(frequency), 'Enter a training frequency from 0 to 7.');
  expect(inRange(activity, 1, 2.1), 'Select a valid activity level.');
  expect(isText(diet, 500), 'Keep dietary preferences under 500 characters.');
  return { age, sex, height, weight, goalWeight, experience, goal, frequency, activity, diet };
}

export function validateProgress(progress) {
  expect(Array.isArray(progress) && progress.length <= 1500, 'Save at most 1,500 progress entries.');
  const dates = new Set();
  return progress.map((entry) => {
    expect(isRecord(entry), 'Each progress entry must be an object.');
    const { date, weight, calories, protein, workouts } = entry;
    const dateFormat = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(date);
    const parsedDate = dateFormat && new Date(date);
    expect(parsedDate && Number.isFinite(parsedDate.valueOf()) && parsedDate.toISOString().slice(0, 10) === date,
      'Enter valid progress dates.');
    expect(!dates.has(date), 'Use one progress entry per day.');
    dates.add(date);
    expect(weight === null || inRange(weight, 30, 350), 'Enter a valid weight.');
    expect(calories === null || inRange(calories, 0, 15000), 'Enter valid calories.');
    expect(protein === null || inRange(protein, 0, 800), 'Enter valid protein grams.');
    expect(inRange(workouts, 0, 10) && Number.isInteger(workouts), 'Enter a valid workout count.');
    return { date, weight, calories, protein, workouts };
  });
}

export function validateMessages(messages, limit) {
  expect(Array.isArray(messages) && messages.length <= limit, `Use at most ${limit} messages.`);
  return messages.map((message) => {
    expect(isRecord(message), 'Each chat message must be an object.');
    const { role, content } = message;
    expect(['user', 'assistant'].includes(role) && isText(content, role === 'user' ? 4000 : 12000) && content.trim(),
      'Enter a valid chat message.');
    return { role, content };
  });
}

export function validateConversations(conversations) {
  expect(Array.isArray(conversations) && conversations.length <= 30, 'Save at most 30 conversations.');
  const ids = new Set();
  return conversations.map((conversation) => {
    expect(isRecord(conversation), 'Each conversation must be an object.');
    const { id, title, messages } = conversation;
    expect(isText(id, 128) && id.trim() && !ids.has(id), 'Use unique conversation IDs.');
    expect(isText(title, 160) && title.trim(), 'Enter a title up to 160 characters.');
    ids.add(id);
    return { id, title, messages: validateMessages(messages, 80) };
  });
}
