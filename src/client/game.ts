import { ApiEndpoint } from "../shared/api.ts";

async function loadImage(postId: string) {
  try {
    const response = await fetch(ApiEndpoint.GetFunnyImage, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ postId }),
    });
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    const data = await response.json();
    console.log(data);
    return data;
  } catch (error) {
    console.error("Error loading image:", error);
  }
}

const postIdInput = document.getElementById("post-id-input") as HTMLInputElement;
const postButton = document.getElementById("reddit-post-button") as HTMLDivElement;
postButton.addEventListener("click", async () => {
  const postID = postIdInput.value;
  console.log(`Post ID:${postID}`);
  const imageData = await loadImage(postID);
  console.log(imageData);
});


