import re
from datetime import date

from fastapi import HTTPException


def require(condition: bool, message: str) -> None:
    if not condition:
        raise HTTPException(400, message)


def consent(value) -> None:
    require(value is True, "Confirm consent to save this data to your account.")


def credentials(body: dict) -> tuple[str, str]:
    email, password = body.get("email"), body.get("password")
    require(isinstance(email, str) and len(email) <= 254 and re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email.strip()) is not None,
            "Enter a valid email address.")
    require(isinstance(password, str) and 12 <= len(password) <= 128, "Use a password between 12 and 128 characters.")
    return email.strip().lower(), password


def profile(value):
    if value is None:
        return None
    require(isinstance(value, dict), "Enter a fitness profile.")
    age, sex, height, weight = (value.get(k) for k in ("age", "sex", "height", "weight"))
    goal_weight = value.get("goalWeight")
    experience, goal, frequency = (value.get(k) for k in ("experience", "goal", "frequency"))
    activity, diet = value.get("activity"), value.get("diet")
    require(isinstance(age, int) and not isinstance(age, bool) and 18 <= age <= 100, "Enter an adult age from 18 to 100.")
    require(sex in ("male", "female", ""), "Select a valid calculator input for sex.")
    require(number(height, 100, 250) and number(weight, 30, 350), "Enter height and weight in the supported metric range.")
    require(goal_weight is None or number(goal_weight, 30, 350), "Enter a valid goal weight.")
    require(experience in ("beginner", "intermediate", "advanced"), "Select a training experience level.")
    require(goal in ("maintain", "lose", "gain", "strength", "muscle", "fitness"), "Select a fitness goal.")
    require(isinstance(frequency, int) and not isinstance(frequency, bool) and 0 <= frequency <= 7, "Enter a training frequency from 0 to 7.")
    require(number(activity, 1, 2.1), "Select a valid activity level.")
    require(isinstance(diet, str) and len(diet) <= 500, "Keep dietary preferences under 500 characters.")
    allowed = {"age", "sex", "height", "weight", "goalWeight", "experience", "goal", "frequency", "activity", "diet"}
    require(set(value) <= allowed, "The fitness profile contains unsupported fields.")
    return {k: value.get(k) for k in allowed}


def number(value, low, high):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and low <= value <= high


def progress(value):
    require(isinstance(value, list) and len(value) <= 1500, "Save at most 1,500 progress entries.")
    found, result = set(), []
    for row in value:
        require(isinstance(row, dict), "Each progress entry must be an object.")
        day = row.get("date")
        try:
            parsed = date.fromisoformat(day)
            require(parsed.isoformat() == day, "Enter valid progress dates.")
        except (TypeError, ValueError):
            require(False, "Enter valid progress dates.")
        require(day not in found, "Use one progress entry per day.")
        found.add(day)
        require(row.get("weight") is None or number(row["weight"], 30, 350), "Enter a valid weight.")
        require(row.get("calories") is None or number(row["calories"], 0, 15000), "Enter valid calories.")
        require(row.get("protein") is None or number(row["protein"], 0, 800), "Enter valid protein grams.")
        workouts = row.get("workouts")
        require(isinstance(workouts, int) and not isinstance(workouts, bool) and 0 <= workouts <= 10, "Enter a valid workout count.")
        require(set(row) == {"date", "weight", "calories", "protein", "workouts"}, "A progress entry contains unsupported fields.")
        result.append({"date": day, "weight": row["weight"], "calories": row["calories"], "protein": row["protein"], "workouts": workouts})
    return result


def conversations(value):
    require(isinstance(value, list) and len(value) <= 30, "Save at most 30 conversations.")
    ids, result = set(), []
    for thread in value:
        require(isinstance(thread, dict), "Each conversation must be an object.")
        external_id, title, messages = thread.get("id"), thread.get("title"), thread.get("messages")
        require(isinstance(external_id, str) and 0 < len(external_id.strip()) and len(external_id) <= 128 and external_id not in ids, "Use unique conversation IDs.")
        require(isinstance(title, str) and 0 < len(title.strip()) and len(title) <= 160, "Enter a title up to 160 characters.")
        ids.add(external_id)
        require(isinstance(messages, list) and len(messages) <= 80, "Use at most 80 messages.")
        checked = []
        for message in messages:
            require(isinstance(message, dict), "Each chat message must be an object.")
            role, content = message.get("role"), message.get("content")
            require(role in ("user", "assistant") and isinstance(content, str) and content.strip() and len(content) <= (4000 if role == "user" else 12000), "Enter a valid chat message.")
            checked.append({"role": role, "content": content})
        result.append({"id": external_id, "title": title, "messages": checked})
    return result
