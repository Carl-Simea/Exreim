import { Card, Empty, PageBody } from "./kit";

export default function DbError({ message }: { message: string }) {
  return (
    <PageBody>
      <Card>
        <Empty title="Can't connect to the database" description={`${message}. Check MONGODB_URI, then reload.`} />
      </Card>
    </PageBody>
  );
}
