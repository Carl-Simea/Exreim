export default function Home() {
  return (
    <main style={{ fontFamily: "system-ui", padding: 24 }}>
      <h1>Expense Agent API</h1>
      <p>POST /api/score with a charge, or {`{ "chargeId": "demo-dinner" }`}.</p>
    </main>
  );
}
