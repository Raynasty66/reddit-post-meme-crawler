import type { IncomingMessage, ServerResponse } from "node:http";
import { context, reddit, redis } from "@devvit/web/server";
import type {
  PartialJsonValue,
  TriggerResponse,
  UiResponse,
} from "@devvit/web/shared";
import {
  ApiEndpoint,
  type DecrementRequest,
  type DecrementResponse,
  type IncrementRequest,
  type IncrementResponse,
  type InitResponse,
  type funnyImage,
} from "../shared/api.ts";
import { once } from "node:events";
//import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { settings } from "@devvit/web/server";
async function createStorageConnection(): Promise<{supabase: SupabaseClient}> {
  const supabaseUrl = await settings.get("SUPABASE_URL");
  const supabaseKey = await settings.get("SUPABASE_KEY");
  /*
  const storageKeyId = await settings.get("SUPABASE_STORAGE_KEY_ID");
  const storageSecretKey = await settings.get("SUPABASE_STORAGE_SECRET_KEY");
  const r2AccessKey = await settings.get("R2_ACCESS_KEY");
  const r2SecretKey = await settings.get("R2_SECRET_KEY");
  const r2AccountID = await settings.get("R2_ACCOUNT_ID");
  */
  const supabase = createClient(supabaseUrl as string, supabaseKey as string);
  /*
  // Supabase S3 storage config (use when storage.supabase.co domain is approved):
  const s3 = new S3Client({
    region: "auto",
    endpoint: "https://gvrsaqbcpimvpgmtepbg.storage.supabase.co/storage/v1/s3",
    credentials: {
      accessKeyId: storageKeyId as string,
      secretAccessKey: storageSecretKey as string,
    },
    forcePathStyle: true,
  });
  // R2 config (for reference):
  // const s3 = new S3Client({
  //   region: "auto",
  //   endpoint: `https://${r2AccountID as string}.r2.cloudflarestorage.com`,
  //   credentials: {
  //     accessKeyId: r2AccessKey as string,
  //     secretAccessKey: r2SecretKey as string,
  //   },
  // });
  */
  return { supabase };
}
export async function serverOnRequest(
  req: IncomingMessage,
  rsp: ServerResponse,
): Promise<void> {
  try {
    await onRequest(req, rsp);
  } catch (err) {
    const msg = `server error; ${err instanceof Error ? err.stack : err}`;
    console.error(msg);
    writeJSON<ErrorResponse>(500, { error: msg, status: 500 }, rsp);
  }
}

async function onRequest(
  req: IncomingMessage,
  rsp: ServerResponse,
): Promise<void> {
  const url = req.url;

  if (!url || url === "/") {
    writeJSON<ErrorResponse>(404, { error: "not found", status: 404 }, rsp);
    return;
  }

  const endpoint = url as ApiEndpoint;

  let body: ApiResponse | UiResponse | ErrorResponse | funnyImage[];
  switch (endpoint) {
    case ApiEndpoint.Init:
      body = await onInit();
      break;
    case ApiEndpoint.Increment:
      body = await onIncrement(req);
      break;
    case ApiEndpoint.Decrement:
      body = await onDecrement(req);
      break;
    case ApiEndpoint.OnPostCreate:
      body = await onMenuNewPost();
      break;
    case ApiEndpoint.OnAppInstall:
      body = await onAppInstall();
      break;
    case ApiEndpoint.GetFunnyImage:
      body = await onGetFunnyImage(req);
      break;
    default:
      endpoint satisfies never;
      body = { error: "not found", status: 404 };
      break;
  }

  writeJSON<PartialJsonValue>("status" in body ? body.status : 200, body, rsp);
}

type ApiResponse = InitResponse | IncrementResponse | DecrementResponse;

type ErrorResponse = {
  error: string;
  status: number;
};

function getPostId(): string {
  if (!context.postId) {
    throw Error("no post ID");
  }
  return context.postId;
}

function getPostCountKey(postId: string): string {
  return `count:${postId}`;
}

async function onInit(): Promise<InitResponse> {
  const postId = getPostId();
  const count = Number((await redis.get(getPostCountKey(postId))) ?? 0);
  return {
    type: "init",
    postId,
    count,
    username: context.username ?? "user",
  };
}

async function onIncrement(req: IncomingMessage): Promise<IncrementResponse> {
  const postId = getPostId();
  const { amount } = await readJSON<IncrementRequest>(req).catch(() => ({
    amount: 1,
  }));
  const incrementBy = Number.isFinite(amount) ? amount : 1;
  const count = await redis.incrBy(getPostCountKey(postId), incrementBy);
  return {
    type: "increment",
    postId,
    count,
  };
}

async function onDecrement(req: IncomingMessage): Promise<DecrementResponse> {
  const postId = getPostId();
  const { amount } = await readJSON<DecrementRequest>(req).catch(() => ({
    amount: 1,
  }));
  const parsedAmount = typeof amount === "number" ? amount : Number(amount);
  const decrementBy = Number.isFinite(parsedAmount) ? parsedAmount : 1;
  const count = Number(
    await redis.incrBy(getPostCountKey(postId), -decrementBy),
  );
  return {
    type: "decrement",
    postId,
    count,
  };
}
async function onGetFunnyImage(req: IncomingMessage): Promise<funnyImage[]> {
    const { postId } = await readJSON<{ postId: string }>(req).catch(() => ({ postId: "1aokvnd" }));
    return getFunnyImage(postId);
}
async function onMenuNewPost(): Promise<UiResponse> {
  const post = await reddit.submitCustomPost({ title: context.appName });
  return {
    showToast: { text: `Post ${post.id} created.`, appearance: "success" },
    navigateTo: post.url,
  };
}

async function onAppInstall(): Promise<TriggerResponse> {
  await reddit.submitCustomPost({
    title: "slandermemescrap",
  });

  return {};
}

function writeJSON<T extends PartialJsonValue>(
  status: number,
  json: Readonly<T>,
  rsp: ServerResponse,
): void {
  const body = JSON.stringify(json);
  const len = Buffer.byteLength(body);
  rsp.writeHead(status, {
    "Content-Length": len,
    "Content-Type": "application/json",
  });
  rsp.end(body);
}

async function readJSON<T>(req: IncomingMessage): Promise<T> {
  const chunks: Uint8Array[] = [];
  req.on("data", (chunk) => chunks.push(chunk));
  await once(req, "end");
  return JSON.parse(`${Buffer.concat(chunks)}`);
}

async function getFunnyImage(postId:string): Promise<funnyImage[]> {
  const results = await getImageByPost(postId);
  console.log("getImageByPost returned:", results.length, "items");
  console.log("results:", JSON.stringify(results));

  await uploadImages(results);
  return results;
}

async function getImageByPost(postID: string): Promise<funnyImage[]> {
  const post = await reddit.getPostById(`t3_${postID}`);
  const comments = await post.comments.all();
  const results: funnyImage[] = [];
  // add all images from post into array 
  if (post.gallery) {
    
    for (const image of post.gallery) {  // or .images
      
      results.push({
        postID:postID,
        postName: post.title,
        imageUrl: image.url,
        commentBody: "",
    });
    }
  }
  //parse comment text for url link for media
  for (const comment of comments) {
    const redditMediaRegex = /https:\/\/preview\.redd\.it\/[^\s")]+/g
    const text = comment.body;
    let match;
    while ((match = redditMediaRegex.exec(text)) !== null) {
      results.push({
        postID:postID,
        postName: post.title,
        imageUrl: match[0],
        commentBody: comment.body,
      });
    }
  }
  return results;
}

async function uploadImages(funnyImages:funnyImage[]): Promise<void> {
  const {supabase} = await createStorageConnection()
  for (const imageInfo of funnyImages){
    console.log("processing imageInfo:", imageInfo.imageUrl);
    try{
      const {imageKey,commentKey} = await registerRow(imageInfo, supabase, imageInfo.commentBody)
      console.log("registerRow keys:", imageKey, commentKey);
      await s3UploadImage(imageKey, imageInfo.imageUrl, supabase)
      console.log("image uploaded");
      await s3UploadComment(commentKey, imageInfo.commentBody, supabase)
      console.log("comment uploaded");
    }
    catch(error) {
      console.error("uploadImages failed:", error);
      throw new Error(String(error))
    }
  }
}

async function s3UploadImage(imageKey:string, imageURL:string, supabase:SupabaseClient): Promise<void>{
  try {
    const response = await fetch(imageURL)
    const buffer = Buffer.from(await response.arrayBuffer())
    const {error} = await supabase.storage.from("slander-stuff").upload(`images/${imageKey}`, buffer, {contentType:"image/jpeg", upsert: true})
    if (error) throw error
    /*
    // S3/Supabase S3 upload (use when storage.supabase.co domain approved):
    await s3.send(new PutObjectCommand({
      Bucket: "slander-stuff",
      Key: `images/${imageKey}`,
      Body: buffer,
      ContentType: "image/jpeg",
    }));
    */
  } catch (error) {
    throw new Error(`Image cannot be put into bucket, error is ${error}`)
  }
}

async function s3UploadComment(commentKey:string|null, commentBody:string, supabase:SupabaseClient): Promise<void>{
  if (commentBody === "" || commentKey === null) return;
  try {
    const {error} = await supabase.storage.from("slander-stuff").upload(`comments/${commentKey}`, commentBody, {contentType:"text/plain", upsert: true})
    if (error) throw error
    /*
    // S3/Supabase S3 upload (use when storage.supabase.co domain approved):
    await s3.send(new PutObjectCommand({
      Bucket: "slander-stuff",
      Key: `comments/${commentKey}`,
      Body: commentBody,
      ContentType: "text/plain",
    }));
    */
  } catch (error) {
    throw new Error(`Comment cannot be put into bucket, error is ${error}`)
  }
}

async function registerRow(imageInfo:funnyImage, supabase:SupabaseClient, commentBody:string): Promise<{imageKey:string,commentKey:string|null}>{
  console.log("registerRow checking for:", imageInfo.imageUrl);
  const { data: oldRow } = await supabase
    .from("ImagesLocation")
    .select("imageKey, commentKey")
    .eq("imageURL", imageInfo.imageUrl)
    .single();
  console.log("oldRow:", oldRow);
  if (oldRow) {
    return { imageKey: oldRow.imageKey, commentKey: oldRow.commentKey };
  }
  let data, error;
  if (commentBody !== "") {
    ({ data, error } = await supabase.from("ImagesLocation").insert({ postID: imageInfo.postID, postName: imageInfo.postName, imageURL: imageInfo.imageUrl }).select());
  } else {
    ({ data, error } = await supabase.from("ImagesLocation").insert({ postID: imageInfo.postID, postName: imageInfo.postName, imageURL: imageInfo.imageUrl, commentKey: null }).select());
  }
  console.log("insert result data:", data, "error:", error);
  if (error){
    throw new Error(`Supabase insert failed: ${error.message}`)
  }
  if (data === null){
    throw new Error(`Empty data`)
  }
  return {
    imageKey: data[0].imageKey,
    commentKey: data[0].commentKey,
  }
}
