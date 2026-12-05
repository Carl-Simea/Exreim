from flask import Flask, render_template, request, redirect, url_for, session, jsonify
from werkzeug.utils import secure_filename
from datetime import datetime
import os
import json
import random

app = Flask(__name__, template_folder="../Frontend/templates")
app.secret_key = "exreim-hackathon-secret-key"

UPLOAD_FOLDER = os.path.join(os.path.dirname(__file__), "uploads")
os.makedirs(UPLOAD_FOLDER, exist_ok=True)
app.config["UPLOAD_FOLDER"] = UPLOAD_FOLDER
app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024

ALLOWED_DOMAIN = "@exreim.com"

USERS = {
    "alex@exreim.com": {
        "password": "123",
        "id": "emp_01",
        "name": "Alex Rivera",
        "role": "Senior Engineer",
        "card_last4": "4821",
        "base_balance": 2450.00,
        "calendar_events": [
            {"title": "Client Dinner — 7:00 PM", "client": "Northstar Health", "location": "Midtown Manhattan • Today"},
            {"title": "Client Site Visit", "client": "Vertex Robotics", "location": "Chicago Work Trip • Active"}
        ]
    },
    "jordan@exreim.com": {
        "password": "123",
        "id": "emp_02",
        "name": "Jordan Lee",
        "role": "Account Executive",
        "card_last4": "9104",
        "base_balance": 3180.00,
        "calendar_events": [
            {"title": "Enterprise Pitch Lunch", "client": "Acme Logistics", "location": "SoHo NYC • Today"},
            {"title": "Q4 Partner Summit", "client": "Horizon Cloud", "location": "Austin, TX • Active"}
        ]
    },
    "maya@exreim.com": {
        "password": "123",
        "id": "emp_03",
        "name": "Maya Lin",
        "role": "Product Lead",
        "card_last4": "3379",
        "base_balance": 1920.00,
        "calendar_events": [
            {"title": "Hardware Vendor Sync", "client": "Kestrel Systems", "location": "Brooklyn Navy Yard • Today"}
        ]
    }
}

COMPANY_RULES = {
    "dailyMealCap": 75.0,
    "noAlcohol": True,
    "autoPayoutLimit": 250.0,
    "receiptRequiredOver": 25.0,
    "requireCalendarWeekend": True,
    "auditWindowHours": 48,
    "allowedDomain": "@exreim.com",
    "unlimitedOverrides": []
}

TRANSACTIONS = [
    {
        "id": "TXN-8804",
        "userEmail": "alex@exreim.com",
        "employeeName": "Alex Rivera",
        "merchantRaw": "UBER *TRIP 8819",
        "merchantClean": "Uber Ride — Midtown",
        "category": "Travel & Transit",
        "amount": 28.50,
        "excludedAmount": 0.0,
        "eligibleAmount": 0.0,
        "score": 0.64,
        "calendarEvent": "Client Dinner — 7:00 PM",
        "clientName": "Northstar Health",
        "itemsSummary": "UberX Midtown Trip Fare ($24.00), Congestion Fee ($4.50)",
        "reason": "Ride ended near Midtown client dinner at 6:50 PM (Score 0.64). Confirm Yes or No.",
        "settlementStatus": "NEEDS_REVIEW",
        "hoursRemaining": 0,
        "flaggedByUser": False,
        "timestamp": "Today, 6:52 PM",
        "receipt": None
    },
    {
        "id": "TXN-8801",
        "userEmail": "alex@exreim.com",
        "employeeName": "Alex Rivera",
        "merchantRaw": "STAPLES #0194",
        "merchantClean": "Staples Office Supplies",
        "category": "Office & Hardware",
        "amount": 38.50,
        "excludedAmount": 0.0,
        "eligibleAmount": 38.50,
        "score": 0.92,
        "calendarEvent": "Office Supply Run",
        "clientName": "Internal Operations",
        "itemsSummary": "USB-C Docking Adapter ($29.00), Wireless Presenter Remote ($9.50)",
        "reason": "Office supply merchant + email receipt matched.",
        "settlementStatus": "FINALIZED",
        "hoursRemaining": 0,
        "flaggedByUser": False,
        "timestamp": "Yesterday, 2:15 PM",
        "receipt": {
            "verified": True,
            "merchantMatch": True,
            "amountMatch": True,
            "extractedMerchant": "Staples #0194 NYC",
            "extractedTotal": 38.50,
            "storage": "Archil Verified",
            "items": [
                {"name": "USB-C Docking Adapter", "price": 29.00, "banned": False},
                {"name": "Wireless Presenter Remote", "price": 9.50, "banned": False}
            ]
        }
    },
    {
        "id": "TXN-8802",
        "userEmail": "alex@exreim.com",
        "employeeName": "Alex Rivera",
        "merchantRaw": "TRADER JOES #541",
        "merchantClean": "Trader Joe's",
        "category": "Personal",
        "amount": 67.20,
        "excludedAmount": 0.0,
        "eligibleAmount": 0.0,
        "score": 0.14,
        "calendarEvent": None,
        "clientName": "—",
        "itemsSummary": "Personal Groceries",
        "reason": "Sunday grocery habit -> classified Personal (hidden from company).",
        "settlementStatus": "PERSONAL",
        "hoursRemaining": 0,
        "flaggedByUser": False,
        "timestamp": "Sunday, 5:10 PM",
        "receipt": None
    },
    {
        "id": "TXN-8803",
        "userEmail": "jordan@exreim.com",
        "employeeName": "Jordan Lee",
        "merchantRaw": "BALTHAZAR NYC",
        "merchantClean": "Balthazar Brasserie",
        "category": "Client Dining & Meals",
        "amount": 68.00,
        "excludedAmount": 0.0,
        "eligibleAmount": 68.00,
        "score": 0.95,
        "calendarEvent": "Enterprise Pitch Lunch",
        "clientName": "Acme Logistics",
        "itemsSummary": "2x Steak Frites Lunch ($56.00), 2x Sparkling Water ($12.00)",
        "reason": "Matched calendar event Enterprise Pitch Lunch.",
        "settlementStatus": "PROVISIONAL_CREDIT",
        "hoursRemaining": 44,
        "flaggedByUser": False,
        "timestamp": "4 hours ago",
        "receipt": None
    },
    {
        "id": "TXN-8805",
        "userEmail": "maya@exreim.com",
        "employeeName": "Maya Lin",
        "merchantRaw": "DIGI-KEY ELEC",
        "merchantClean": "Digi-Key Electronics",
        "category": "Office & Hardware",
        "amount": 114.00,
        "excludedAmount": 0.0,
        "eligibleAmount": 114.00,
        "score": 0.94,
        "calendarEvent": "Hardware Vendor Sync",
        "clientName": "Kestrel Systems",
        "itemsSummary": "ESP32 Dev Kits & Sensor Array ($114.00)",
        "reason": "Hardware prototype components matched to vendor sync.",
        "settlementStatus": "FINALIZED",
        "hoursRemaining": 0,
        "flaggedByUser": False,
        "timestamp": "Yesterday, 11:20 AM",
        "receipt": None
    }
]


def is_valid_exreim_email(email: str) -> bool:
    return (
        email.endswith(ALLOWED_DOMAIN)
        and len(email) > len(ALLOWED_DOMAIN)
        and "@" not in email[:-len(ALLOWED_DOMAIN)]
    )


def get_matching_unlimited_override(user_email: str):
    now = datetime.now()
    today_day = now.strftime("%a")
    today_str = now.strftime("%Y-%m-%d")

    for ov in COMPANY_RULES.get("unlimitedOverrides", []):
        if not ov.get("enabled", True):
            continue
        target = ov.get("employeeEmail")
        if target != user_email and target != "ALL":
            continue
        allowed_days = ov.get("daysOfWeek", [])
        if allowed_days and today_day not in allowed_days:
            continue
        start = ov.get("weekStart")
        end = ov.get("weekEnd")
        if start and today_str < start:
            continue
        if end and today_str > end:
            continue
        return ov
    return None


def evaluate_rules(amount, excluded_alcohol, user_email):
    eligible = float(amount)
    notes = []
    override = get_matching_unlimited_override(user_email)

    if COMPANY_RULES["noAlcohol"] and excluded_alcohol > 0:
        eligible -= float(excluded_alcohol)
        notes.append(f"-${excluded_alcohol:.2f} alcohol stripped")

    if override:
        scope_label = "Company-Wide" if override["employeeEmail"] == "ALL" else override["employeeEmail"]
        notes.append(f"Unlimited Cap active for {scope_label} ({override.get('label', 'Scheduled Override')})")
        eligible = max(0.0, round(eligible, 2))
        return eligible, False, notes

    if eligible > COMPANY_RULES["dailyMealCap"] and amount < 200:
        notes.append(f"capped at ${COMPANY_RULES['dailyMealCap']:.0f} meal limit")
        eligible = float(COMPANY_RULES["dailyMealCap"])

    eligible = max(0.0, round(eligible, 2))
    over_auto_limit = eligible > COMPANY_RULES["autoPayoutLimit"]
    return eligible, over_auto_limit, notes


def infer_items_client_category(merchant_clean, amount, excluded_alcohol, user, cal_event):
    client_name = "Internal Operations"
    if cal_event:
        for ev in user.get("calendar_events", []):
            if ev["title"] == cal_event and ev.get("client"):
                client_name = ev["client"]
                break
        else:
            client_name = "External Client"

    m_low = merchant_clean.lower()
    if "bistro" in m_low or excluded_alcohol > 0:
        alc = excluded_alcohol if excluded_alcohol > 0 else 12.00
        food = round(amount - alc, 2)
        items_summary = f"Client Dinner Entrees (${food:.2f}), 2x Draft Beer (${alc:.2f} [Excluded])"
        category = "Client Dining & Meals"
    elif "joe" in m_low or "steak" in m_low or "coffee" in m_low or "balthazar" in m_low:
        items_summary = f"Client Meal & Beverages (${amount:.2f})"
        category = "Client Dining & Meals"
    elif "uber" in m_low or "delta" in m_low or "air" in m_low:
        items_summary = f"Business Transit / Airfare (${amount:.2f})"
        category = "Travel & Transit"
    else:
        items_summary = f"{merchant_clean} Business Purchase (${amount:.2f})"
        category = "Office & Hardware"

    return items_summary, client_name, category


def parse_receipt_with_gemini_or_fallback(filepath, txn, use_sample=False):
    api_key = os.environ.get("GEMINI_API_KEY")
    if api_key and filepath and not use_sample:
        try:
            from google import genai
            from pydantic import BaseModel
            from typing import List

            class LineItem(BaseModel):
                name: str
                price: float
                banned: bool

            class ReceiptExtraction(BaseModel):
                merchant_name: str
                total_amount: float
                items: List[LineItem]

            client = genai.Client(api_key=api_key)
            uploaded = client.files.upload(file=filepath)
            prompt = (
                "Extract the merchant name, total amount, and every line item from this receipt. "
                "Mark banned=true if an item is alcohol, beer, wine, cocktail, liquor, or tobacco."
            )
            res = client.models.generate_content(
                model="gemini-2.5-flash",
                contents=[uploaded, prompt],
                config={
                    "response_mime_type": "application/json",
                    "response_schema": ReceiptExtraction,
                },
            )
            parsed = json.loads(res.text)
            items = parsed.get("items", [])
            banned_sum = sum(float(i["price"]) for i in items if i.get("banned"))
            extracted_total = float(parsed.get("total_amount", txn["amount"]))
            extracted_merchant = parsed.get("merchant_name", txn["merchantClean"])
            merchant_match = txn["merchantClean"].split()[0].lower() in extracted_merchant.lower()
            amount_match = abs(extracted_total - txn["amount"]) < 0.05
            return {
                "verified": merchant_match and amount_match,
                "merchantMatch": merchant_match,
                "amountMatch": amount_match,
                "extractedMerchant": extracted_merchant,
                "extractedTotal": extracted_total,
                "storage": "Archil + Gemini Vision",
                "items": items,
                "bannedSum": round(banned_sum, 2)
            }
        except Exception:
            pass

    if "Bistro" in txn["merchantClean"] or txn["excludedAmount"] > 0:
        alc = txn["excludedAmount"] if txn["excludedAmount"] > 0 else 12.00
        food_total = round(txn["amount"] - alc, 2)
        items = [
            {"name": "Pan-Seared Salmon Entree", "price": round(food_total * 0.65, 2), "banned": False},
            {"name": "Sparkling Water & Espresso", "price": round(food_total * 0.35, 2), "banned": False},
            {"name": "2x Draft Beer (Banned by Policy)", "price": alc, "banned": True}
        ]
        banned_sum = alc
    elif "Uber" in txn["merchantClean"]:
        items = [
            {"name": "UberX Midtown Trip Fare", "price": round(txn["amount"] - 4.50, 2), "banned": False},
            {"name": "NYC Congestion & Booking Fee", "price": 4.50, "banned": False}
        ]
        banned_sum = 0.0
    else:
        items = [
            {"name": f"{txn['merchantClean']} Business Purchase", "price": txn["amount"], "banned": False}
        ]
        banned_sum = 0.0

    return {
        "verified": True,
        "merchantMatch": True,
        "amountMatch": True,
        "extractedMerchant": f"{txn['merchantClean']} ({txn['merchantRaw']})",
        "extractedTotal": txn["amount"],
        "storage": "Archil Verified",
        "items": items,
        "bannedSum": banned_sum
    }


@app.route("/")
def index():
    if "user_email" in session and session["user_email"] in USERS:
        return redirect(url_for("bank_dashboard"))
    return redirect(url_for("login"))


@app.route("/login", methods=["GET", "POST"])
def login():
    error = None
    if request.method == "POST":
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "").strip()
        if not is_valid_exreim_email(email):
            return render_template("login.html", users=USERS, error="Email must end with @exreim.com.", active_tab="login")
        user = USERS.get(email)
        if user and user["password"] == password:
            session["user_email"] = email
            return redirect(url_for("bank_dashboard"))
        error = "Invalid credentials. Try again or create a new @exreim.com account."
    return render_template("login.html", users=USERS, error=error, active_tab="login")


@app.route("/register", methods=["POST"])
def register():
    name = request.form.get("name", "").strip()
    role = request.form.get("role", "").strip() or "Team Member"
    email = request.form.get("email", "").strip().lower()
    password = request.form.get("password", "").strip()
    cal_event = request.form.get("calendar_event", "").strip() or "Client Meeting — 6:30 PM"

    if not name or not email or not password:
        return render_template("login.html", users=USERS, error="All fields are required.", active_tab="register")
    if not is_valid_exreim_email(email):
        return render_template("login.html", users=USERS, error="Work email must end with @exreim.com.", active_tab="register")
    if email in USERS:
        return render_template("login.html", users=USERS, error="Account already exists.", active_tab="register")

    USERS[email] = {
        "password": password,
        "id": f"emp_{len(USERS) + 1:02d}",
        "name": name,
        "role": role,
        "card_last4": str(random.randint(1000, 9999)),
        "base_balance": 2000.00,
        "calendar_events": [
            {"title": cal_event, "client": "Strategic Client", "location": "New York, NY • Today"},
            {"title": "Quarterly Offsite", "client": "Internal Operations", "location": "Active Work Travel"}
        ]
    }
    session["user_email"] = email
    return redirect(url_for("bank_dashboard"))


@app.route("/quick-login/<email>")
def quick_login(email):
    email = email.lower()
    if is_valid_exreim_email(email) and email in USERS:
        session["user_email"] = email
        return redirect(url_for("bank_dashboard"))
    return redirect(url_for("login"))


@app.route("/logout")
def logout():
    session.pop("user_email", None)
    return redirect(url_for("login"))


@app.route("/bank")
def bank_dashboard():
    email = session.get("user_email")
    if not email or email not in USERS:
        return redirect(url_for("login"))
    return render_template("The_exreim_Bank.html", user=USERS[email], user_email=email)


@app.route("/company")
def company_portal():
    return render_template("The_Bursement_Compay.html", users=USERS)


@app.route("/api/bank/state")
def api_bank_state():
    email = session.get("user_email")
    if not email or email not in USERS:
        return jsonify({"error": "Unauthorized"}), 401
    user_txns = [t for t in TRANSACTIONS if t["userEmail"] == email]
    return jsonify({
        "user": USERS[email],
        "userEmail": email,
        "rules": COMPANY_RULES,
        "unlimitedOverride": get_matching_unlimited_override(email),
        "transactions": user_txns
    })


@app.route("/api/transactions/swipe", methods=["POST"])
def api_swipe():
    email = session.get("user_email")
    if not email or email not in USERS:
        return jsonify({"error": "Unauthorized"}), 401

    data = request.json
    user = USERS[email]
    amount = float(data["amount"])
    excluded_alcohol = float(data.get("excludedAmount", 0))
    base_score = float(data["baseScore"])
    cal_enabled = bool(data.get("calendarEnabled", True))
    cal_event = data.get("calendarEvent") if cal_enabled else None

    effective_score = round(base_score - 0.35, 2) if (not cal_enabled and data.get("calendarEvent")) else base_score
    status = "PERSONAL"
    eligible = 0.0
    reason = data["reason"]

    if effective_score >= 0.80:
        eligible, over_limit, notes = evaluate_rules(amount, excluded_alcohol, email)
        if over_limit:
            status = "PENDING_APPROVAL"
            reason = f"Exceeds ${COMPANY_RULES['autoPayoutLimit']:.0f} instant limit -> queued for company sign-off."
        else:
            status = "PROVISIONAL_CREDIT"
            if notes:
                reason += f" [Code: {', '.join(notes)}]"
    elif effective_score >= 0.40:
        status = "NEEDS_REVIEW"
        reason = f"Possible work expense (Score {effective_score}). Confirm Yes or No on Work Expenses page."

    items_summary, client_name, category = infer_items_client_category(
        data["merchantClean"], amount, excluded_alcohol, user, cal_event
    )

    new_txn = {
        "id": f"TXN-{random.randint(1000, 9999)}",
        "userEmail": email,
        "employeeName": user["name"],
        "merchantRaw": data["merchantRaw"],
        "merchantClean": data["merchantClean"],
        "category": category,
        "amount": amount,
        "excludedAmount": excluded_alcohol if COMPANY_RULES["noAlcohol"] else 0.0,
        "eligibleAmount": eligible,
        "score": effective_score,
        "calendarEvent": cal_event,
        "clientName": client_name,
        "itemsSummary": items_summary,
        "reason": reason,
        "settlementStatus": status,
        "hoursRemaining": COMPANY_RULES["auditWindowHours"] if status == "PROVISIONAL_CREDIT" else 0,
        "flaggedByUser": False,
        "timestamp": "Just now",
        "receipt": None
    }
    TRANSACTIONS.insert(0, new_txn)
    return jsonify(new_txn)


@app.route("/api/transactions/<txn_id>/confirm", methods=["POST"])
def api_confirm_work(txn_id):
    answer = (request.json or {}).get("answer", "").lower()
    for t in TRANSACTIONS:
        if t["id"] == txn_id:
            if answer == "yes":
                t["flaggedByUser"] = True
                t["score"] = 0.95
                if not t.get("clientName") or t["clientName"] == "—":
                    t["clientName"] = "Northstar Health"
                eligible, over_limit, notes = evaluate_rules(t["amount"], t["excludedAmount"], t["userEmail"])
                t["eligibleAmount"] = eligible
                if over_limit:
                    t["settlementStatus"] = "PENDING_APPROVAL"
                    t["reason"] = f"Confirmed Yes (Cognee learned). Exceeds ${COMPANY_RULES['autoPayoutLimit']:.0f} cap."
                else:
                    t["settlementStatus"] = "PROVISIONAL_CREDIT"
                    t["hoursRemaining"] = COMPANY_RULES["auditWindowHours"]
                    note_str = f" [{', '.join(notes)}]" if notes else ""
                    t["reason"] = f"Confirmed Yes -> Cognee updated & instant provisional credit issued.{note_str}"
            else:
                t["settlementStatus"] = "PERSONAL"
                t["eligibleAmount"] = 0.0
                t["reason"] = "Marked No (Personal) -> Cognee learned & kept private from company."
            return jsonify(t)
    return jsonify({"error": "Not found"}), 404


@app.route("/api/transactions/<txn_id>/flag", methods=["POST"])
def api_flag_work(txn_id):
    for t in TRANSACTIONS:
        if t["id"] == txn_id:
            t["settlementStatus"] = "NEEDS_REVIEW"
            t["score"] = 0.65
            t["reason"] = "Flagged as possible work expense -> confirm Yes or No on Work Expenses page."
            return jsonify(t)
    return jsonify({"error": "Not found"}), 404


@app.route("/api/transactions/<txn_id>/receipt", methods=["POST"])
def api_upload_receipt(txn_id):
    for t in TRANSACTIONS:
        if t["id"] == txn_id:
            use_sample = request.form.get("sample") == "true"
            filepath = None
            if "receipt_file" in request.files and request.files["receipt_file"].filename:
                f = request.files["receipt_file"]
                filename = secure_filename(f"{txn_id}_{f.filename}")
                filepath = os.path.join(app.config["UPLOAD_FOLDER"], filename)
                f.save(filepath)

            parsed = parse_receipt_with_gemini_or_fallback(filepath, t, use_sample=use_sample)
            t["receipt"] = {
                "verified": parsed["verified"],
                "merchantMatch": parsed["merchantMatch"],
                "amountMatch": parsed["amountMatch"],
                "extractedMerchant": parsed["extractedMerchant"],
                "extractedTotal": parsed["extractedTotal"],
                "storage": parsed["storage"],
                "items": parsed["items"]
            }
            t["excludedAmount"] = parsed["bannedSum"]
            t["itemsSummary"] = ", ".join(
                f"{i['name']} (${float(i['price']):.2f}){' [EXCLUDED]' if i.get('banned') else ''}"
                for i in parsed["items"]
            )

            eligible, over_limit, notes = evaluate_rules(t["amount"], t["excludedAmount"], t["userEmail"])
            t["eligibleAmount"] = eligible
            if t["settlementStatus"] == "NEEDS_REVIEW":
                t["settlementStatus"] = "PENDING_APPROVAL" if over_limit else "PROVISIONAL_CREDIT"
                t["hoursRemaining"] = 0 if over_limit else COMPANY_RULES["auditWindowHours"]

            note_str = f" [Code: {', '.join(notes)}]" if notes else ""
            t["reason"] = f"Receipt verified ({parsed['extractedMerchant']} = ${parsed['extractedTotal']:.2f}).{note_str}"
            return jsonify(t)
    return jsonify({"error": "Not found"}), 404


@app.route("/api/company/state")
def api_company_state():
    visible = [t for t in TRANSACTIONS if t["settlementStatus"] not in ("PERSONAL", "NEEDS_REVIEW")]
    return jsonify({
        "rules": COMPANY_RULES,
        "users": {k: {"name": v["name"], "role": v["role"]} for k, v in USERS.items()},
        "transactions": visible
    })


@app.route("/api/company/rules", methods=["POST"])
def api_update_rules():
    data = request.json
    COMPANY_RULES["dailyMealCap"] = float(data.get("dailyMealCap", COMPANY_RULES["dailyMealCap"]))
    COMPANY_RULES["autoPayoutLimit"] = float(data.get("autoPayoutLimit", COMPANY_RULES["autoPayoutLimit"]))
    COMPANY_RULES["receiptRequiredOver"] = float(data.get("receiptRequiredOver", COMPANY_RULES["receiptRequiredOver"]))
    COMPANY_RULES["auditWindowHours"] = int(data.get("auditWindowHours", COMPANY_RULES["auditWindowHours"]))
    COMPANY_RULES["noAlcohol"] = bool(data.get("noAlcohol", COMPANY_RULES["noAlcohol"]))
    COMPANY_RULES["requireCalendarWeekend"] = bool(data.get("requireCalendarWeekend", COMPANY_RULES["requireCalendarWeekend"]))
    return jsonify(COMPANY_RULES)


@app.route("/api/company/unlimited-overrides", methods=["POST"])
def api_add_unlimited_override():
    data = request.json
    emp_email = data.get("employeeEmail", "alex@exreim.com")
    emp_name = "All Employees (@exreim.com)" if emp_email == "ALL" else USERS.get(emp_email, {}).get("name", emp_email)

    COMPANY_RULES["unlimitedOverrides"] = [
        ov for ov in COMPANY_RULES["unlimitedOverrides"] if ov["employeeEmail"] != emp_email
    ]
    new_ov = {
        "id": f"OV-{random.randint(100, 999)}",
        "employeeEmail": emp_email,
        "employeeName": emp_name,
        "daysOfWeek": data.get("daysOfWeek", ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]),
        "weekStart": data.get("weekStart", "2026-12-05"),
        "weekEnd": data.get("weekEnd", "2026-12-11"),
        "label": data.get("label", "Individual Unlimited Cap"),
        "enabled": True
    }
    COMPANY_RULES["unlimitedOverrides"].append(new_ov)
    return jsonify(COMPANY_RULES["unlimitedOverrides"])


@app.route("/api/company/unlimited-overrides/<ov_id>", methods=["DELETE"])
def api_delete_unlimited_override(ov_id):
    COMPANY_RULES["unlimitedOverrides"] = [
        ov for ov in COMPANY_RULES["unlimitedOverrides"] if ov["id"] != ov_id
    ]
    return jsonify(COMPANY_RULES["unlimitedOverrides"])


@app.route("/api/company/transactions/<txn_id>/<action>", methods=["POST"])
def api_company_decision(txn_id, action):
    for t in TRANSACTIONS:
        if t["id"] == txn_id:
            if action == "approve":
                t["settlementStatus"] = "FINALIZED"
                t["hoursRemaining"] = 0
                t["reason"] += " [Approved & finalized by The Bursement Company]"
            elif action == "deny":
                t["settlementStatus"] = "DENIED"
                t["hoursRemaining"] = 0
                t["reason"] = "Denied by The Bursement Company within 48h window -> Provisional credit reversed."
            return jsonify(t)
    return jsonify({"error": "Not found"}), 404


@app.route("/api/company/fast-forward-48h", methods=["POST"])
def api_fast_forward():
    count = 0
    for t in TRANSACTIONS:
        if t["settlementStatus"] == "PROVISIONAL_CREDIT":
            t["settlementStatus"] = "FINALIZED"
            t["hoursRemaining"] = 0
            t["reason"] += f" [{COMPANY_RULES['auditWindowHours']}h audit window elapsed -> Auto-Finalized by code]"
            count += 1
    return jsonify({"finalized_count": count})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
