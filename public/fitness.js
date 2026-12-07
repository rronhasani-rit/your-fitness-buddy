export const activity = {1.2:'Mostly seated',1.375:'Lightly active',1.55:'Moderately active',1.725:'Very active',1.9:'Highly active'};
export const goals = {maintain:'Maintain',lose:'Lose body fat',gain:'Gain weight',strength:'Improve strength',muscle:'Build muscle',fitness:'General fitness'};
export const levels = {beginner:'Beginner',intermediate:'Intermediate',advanced:'Advanced'};
export const sources = {
  energy:'https://pubmed.ncbi.nlm.nih.gov/2305711/',
  protein:'https://pubmed.ncbi.nlm.nih.gov/28698222/',
  training:'https://acsm.org/resistance-training-guidelines-update-2026/',
  fiber:'https://nap.nationalacademies.org/skim.php?act=nap&chap=110-121&record_id=11537',
  food:'https://fdc.nal.usda.gov/'
};

export function calculate({age, sex, height, weight, activity: factor, goal, proteinRatio=1.8, fatRatio=.25}) {
  if (![age,height,weight,factor,proteinRatio,fatRatio].every(Number.isFinite) ||
      age < 18 || age > 100 || height < 100 || height > 250 || weight < 30 || weight > 350 ||
      !Object.hasOwn(activity, factor) || !Object.hasOwn(goals, goal) ||
      !['male','female'].includes(sex) || proteinRatio < 1.6 || proteinRatio > 2.2 || fatRatio < .2 || fatRatio > .3) {
    throw new Error('Enter valid adult measurements and select a formula setting.');
  }
  const bmr = 10 * weight + 6.25 * height - 5 * age + (sex === 'male' ? 5 : -161);
  const maintenance = Math.round(bmr * factor);
  const bmi = weight / (height / 100) ** 2;
  const lossFloor = Math.max(Math.ceil(bmr), 1500);
  const candidate = Math.max(lossFloor, maintenance - Math.min(300, Math.floor(maintenance * .1)));
  const loss = bmi >= 20 && candidate < maintenance ? candidate : null;
  const gainEstimate = maintenance + Math.min(250, Math.round(maintenance * .08));
  const gain = gainEstimate >= 1200 ? gainEstimate : null;
  const target = goal === 'lose' ? loss : ['muscle','gain'].includes(goal) ? gain : maintenance;
  const base = {bmr:Math.round(bmr),maintenance,loss,gain,target};
  if (target === null || target < 1200) return {...base,target:null,reason:'These inputs are outside the range for an automated target. A registered dietitian can help you set one.'};
  const protein = weight * proteinRatio;
  const fat = Math.max(target * fatRatio / 9, weight * .6);
  const carbs = (target - protein * 4 - fat * 9) / 4;
  if (fat > target * .3 / 9 || carbs <= 0) return {...base,reason:'The selected macronutrient targets exceed this calorie budget. Adjust the goal or review the estimate with a dietitian.'};
  return {...base,protein,fat,carbs,fiber:target*.014};
}

const movements = {
  squat: ['Quads, glutes',['Chair squat','Goblet squat','Barbell squat'],'Sit between your hips, track your knees over your toes, then stand tall.'],
  hinge: ['Hamstrings, glutes',['Single-leg hip hinge','Dumbbell Romanian deadlift','Barbell Romanian deadlift'],'Soften your knees, reach your hips back and stop before your back rounds.'],
  lunge: ['Quads, glutes',['Reverse lunge','Dumbbell reverse lunge','Dumbbell split squat'],'Step back, lower under control and drive through your front foot.'],
  press: ['Chest, triceps',['Incline push-up','Dumbbell floor press','Barbell bench press'],'Lower with control and press away while keeping your shoulders steady.'],
  row: ['Upper back, biceps',['Prone W raise','One-arm dumbbell row','Seated cable row'],'Pull your elbows back without shrugging, then return slowly.'],
  vertical: ['Lats, upper back',['Prone pulldown','Dumbbell pullover','Lat pulldown'],[
    'Lie face down. Reach your arms forward just above the floor, then draw your elbows down toward your ribs.',
    'Lie on your back. With elbows slightly bent, lower the dumbbell behind your head as far as comfortable, then bring it back above your chest.',
    'Draw your elbows down to bring the bar toward your upper chest, then let it rise under control.'
  ]],
  overhead: ['Shoulders, triceps',['Pike push-up','Dumbbell overhead press','Barbell overhead press'],'Brace your trunk and press through a comfortable range.'],
  bridge: ['Glutes, hamstrings',['Glute bridge','Dumbbell glute bridge','Barbell hip thrust'],'Push through your feet and pause at the top without arching your back.'],
  calf: ['Calves',['Standing calf raise','Dumbbell calf raise','Machine calf raise'],'Rise onto your toes, pause and lower slowly.'],
  core: ['Abdominals',['Dead bug','Dead bug','Pallof press'],[
    'Lie on your back with arms and knees raised. Lower one arm and the opposite leg while keeping your lower back steady.',
    'Lie on your back with arms and knees raised. Lower one arm and the opposite leg while keeping your lower back steady.',
    'Stand sideways to a cable at chest height. Press the handle straight ahead while keeping your hips and shoulders still.'
  ]]
};
const fullA = ['squat','press','row','bridge','core'];
const fullB = ['lunge','overhead','vertical','hinge','calf'];
export const programs = {
  full:['Full Body',[['Full Body A',fullA],['Full Body B',fullB]]],
  ppl:['Push / Pull / Legs',[['Push',['press','overhead']],['Pull',['row','vertical']],['Legs',['squat','hinge','lunge','calf']]]],
  upper:['Upper / Lower',[['Upper',['press','row','overhead','vertical']],['Lower',['squat','hinge','lunge','calf','core']]]],
  strength:['Strength Training',[['Strength A',['squat','press','row','core']],['Strength B',['hinge','overhead','vertical','lunge']]]],
  hypertrophy:['Hypertrophy',[['Upper',['press','row','overhead','vertical']],['Lower',['squat','hinge','bridge','calf']]]],
  body:['Bodyweight / Calisthenics',[['Bodyweight A',fullA],['Bodyweight B',fullB]]],
  beginner:['Beginner Program',[['Fundamentals',['squat','press','row','bridge','core']]]]
};
export const equipment = {body:'Bodyweight',dumbbell:'Dumbbells',gym:'Full gym'};

export function workout(program, level, gear, days) {
  if (!Object.hasOwn(programs, program) || !Object.hasOwn(levels, level) || !Object.hasOwn(equipment, gear) ||
      !Number.isInteger(days) || days < 1 || days > 7) {
    throw new Error('Select a program, experience level, equipment and one to seven available days.');
  }
  const bodyweight = program === 'body' || gear === 'body';
  const difficulty = Object.keys(levels).indexOf(program === 'beginner' ? 'beginner' : level);
  const gearIndex = bodyweight ? 0 : Object.keys(equipment).indexOf(gear);
  const strength = program === 'strength' && !bodyweight;
  const sets = difficulty + 2;
  const recoveryLimit = ['beginner','body','full','strength'].includes(program) || difficulty === 0 ? 3 : 4;
  const frequency = Math.min(days, recoveryLimit);
  const split = programs[program][1];
  const weeks = [];
  for (let offset = 0; weeks.length === 0 || offset % split.length !== 0; offset += frequency) {
    weeks.push(Array.from({length:frequency}, (_,i) => split[(i+offset) % split.length][0]));
  }
  const sessions = split.map(([name, keys]) => [name, keys.map((key,index) => {
    const [muscles,names, instructions] = movements[key];
    const primaryLift = strength && index < 2;
    const reps = primaryLift ? ['8–10','5–8','3–6'][difficulty] : ['8–12','10–15','8–15'][difficulty];
    const rest = primaryLift ? ['90–120 sec','2–3 min','3–4 min'][difficulty] : ['60–90 sec','90–120 sec','90–150 sec'][difficulty];
    return {name:names[gearIndex],muscles,instructions:Array.isArray(instructions) ? instructions[gearIndex] : instructions,
      sets,reps:key === 'core' ? '6–10 per side' : reps,rest};
  })]);
  return {schedule:weeks[0],weeks,sessions};
}

export const foods = [
  ['Chicken breast','100 g, cooked',165,31,'omnivore'],
  ['Salmon','100 g, cooked',206,22,'omnivore'],
  ['Plain Greek yogurt','170 g, nonfat',100,17,'vegetarian'],
  ['Eggs','2 large, boiled',156,13,'vegetarian'],
  ['Lentils','1 cup, cooked',230,18,'vegan'],
  ['Edamame','1 cup, cooked and shelled',190,18,'vegan'],
  ['Firm tofu','100 g',144,17,'vegan'],
  ['Chickpeas','½ cup, cooked',135,7,'vegan']
];
