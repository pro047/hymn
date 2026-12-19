import AccountPage from "../../pages/account-page";
import { postsCountOf } from "../../lib/my-posts";
import MyTeamsSection from "../team/components/my-teams-section";
import { useMyPosts } from "./hooks/use-my-posts";
import MyPostsPanel from "./my-posts-panel";
import NicknameSection from "./nickname-section";

/** Fills the account page's slots with the parts that ask the server. */
export default function AccountScreen() {
  const { state, drop } = useMyPosts();

  return (
    <AccountPage
      nicknameSection={<NicknameSection />}
      teamsSection={<MyTeamsSection />}
      postsCount={postsCountOf(state)}
      postsPanel={<MyPostsPanel state={state} onDrop={drop} />}
    />
  );
}
