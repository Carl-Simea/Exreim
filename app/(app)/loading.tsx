import { Card, PageBody, Skeleton } from "./_ui/kit";

export default function Loading() {
  return (
    <>
      <div className="flex h-14 items-center border-b border-gray-200 px-8">
        <Skeleton className="h-5 w-32" />
      </div>
      <PageBody>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Card key={i} className="space-y-3 px-6 py-5">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-7 w-36" />
              <Skeleton className="h-3 w-24" />
            </Card>
          ))}
        </div>
        <Card className="space-y-3 p-6">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </Card>
      </PageBody>
    </>
  );
}
