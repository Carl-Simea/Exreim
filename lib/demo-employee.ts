// Demo: any phone number can try the product. An unknown number becomes an employee cloned from the
// demo employee (same office, hours and history shape), so texts go to and replies come from that phone.
import type { Collections } from "./db";
import type { Employee } from "./types";

export async function findOrCreateDemoEmployee(c: Collections, phone: string): Promise<Employee | null> {
  const existing = await c.employees.findOne({ phone }, { projection: { _id: 0 } });
  if (existing) return existing;
  const template = await c.employees.findOne({ id: process.env.DEMO_EMPLOYEE_ID ?? "emp_priya" }, { projection: { _id: 0 } });
  if (!template) return null;
  const emp: Employee = {
    ...template,
    id: `emp_demo_${phone.replace(/[^0-9]/g, "")}`,
    name: `Guest ${phone.slice(-4)}`,
    phone,
  };
  try {
    await c.employees.insertOne({ ...emp });
  } catch {
    // raced with another request for the same phone
  }
  return (await c.employees.findOne({ phone }, { projection: { _id: 0 } })) ?? emp;
}
